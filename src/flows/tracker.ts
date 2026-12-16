// Follows the transcripts of the LIVE terminals and keeps one SessionFlow per terminal up to date.
//
//  - Finds each session's folder under `<claude dir>/projects/` and reads only what is new (LineReader).
//  - One inotify watch per folder (never recursive); a changed file is read ~100-400 ms later.
//  - A slow rescan every `rescanMs` is the safety net (inotify can miss events or fail), and it is also
//    what lets "no news for 10 minutes" turn a node into "unknown".
//  - Only sessions told to `track()` are read. Nothing is written, and nothing is kept on disk.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import type { FlowNode } from '../shared/flow.ts';
import type { TerminalState } from '../shared/state.ts';
import { isSessionId } from '../shared/ids.ts';
import { LineReader } from '../util/line-reader.ts';
import { TranscriptWatcher } from '../watcher/transcript-watcher.ts';
import { parseAgentMeta, parseJournalLine, parseRunSummary, parseTranscriptLine, safeId, type JournalEvent } from './parse.ts';
import { SessionFlow, type FlowContext } from './session-flow.ts';

const MAIN_TAIL_BYTES = 1024 * 1024;
const AGENT_TAIL_BYTES = 256 * 1024;
const MAX_JSON_BYTES = 256 * 1024;
const MAX_WALK_DEPTH = 5;
const MAX_AGENT_FILES = 400;
const FIND_EVERY_MS = 300;
const FIND_FOR_MS = 2 * 60_000;
const SKIP_DIRS = new Set(['memory', 'tool-results']);

export interface TrackerOptions {
  /** Claude Code's folder (normally `~/.claude`); the transcripts are under `projects/`. */
  readonly claudeDir: string;
  readonly now?: () => number;
  /** The tree of a terminal changed (it is sent whole). */
  readonly onFlow: (sid: string, nodes: readonly FlowNode[]) => void;
  /** Something the terminal list shows (its last line, whether work goes on) may have changed. */
  readonly onSession: (sid: string) => void;
  readonly waitMs?: number;
  readonly maxMs?: number;
  readonly rescanMs?: number;
}

export interface TrackedSession {
  readonly sid: string;
  readonly cwd: string | null;
  /** The terminal's name and state as the list shows them (the root of the tree shows them). */
  readonly name?: string;
  readonly state?: TerminalState;
}

interface Tracked {
  readonly sid: string;
  readonly cwd: string | null;
  readonly flow: SessionFlow;
  projectDir: string | null;
  name: string;
  state: TerminalState;
  main: LineReader | null;
  readonly readers: Map<string, LineReader>;
  /** mtime+size of the small json files already read, so a rescan does not read them again. */
  readonly seen: Map<string, string>;
  nodesSig: string;
  sessionSig: string;
  /** When we first heard of the session (a transcript that does not exist yet is looked for only for a while). */
  readonly since: number;
}

/** Claude Code names a project folder after the working folder: every character that is not a letter or digit becomes "-". */
export function projectFolderName(cwd: string): string {
  return cwd.replace(/[^A-Za-z0-9]/g, '-');
}

export class FlowTracker {
  readonly #o: TrackerOptions;
  readonly #now: () => number;
  readonly #sessions = new Map<string, Tracked>();
  readonly #watcher: TranscriptWatcher;
  #timer: NodeJS.Timeout | null = null;
  #findTimer: NodeJS.Timeout | null = null;
  #folderListing: { readonly at: number; readonly names: readonly string[] } | null = null;

  constructor(options: TrackerOptions) {
    this.#o = options;
    this.#now = options.now ?? Date.now;
    this.#watcher = new TranscriptWatcher({
      root: this.#projectsDir,
      waitMs: options.waitMs ?? 100,
      maxMs: options.maxMs ?? 400,
      extensions: ['.jsonl', '.json'],
      onChange: (paths) => {
        this.#changed(paths);
      },
      onNewFolder: (folder) => {
        this.#newFolder(folder);
      },
    });
    // macOS reports new sub-folders late or not at all to a per-folder watch, so its safety net looks more often.
    const every = options.rescanMs ?? (process.platform === 'darwin' ? 5_000 : 30_000);
    this.#timer = setInterval(() => {
      this.#rescanAll();
    }, every);
    this.#timer.unref();
  }

  get #projectsDir(): string {
    return path.join(this.#o.claudeDir, 'projects');
  }

  /** Is inotify working? (Not it: the slow rescan is all there is.) */
  get watchFailures(): number {
    return this.#watcher.failures;
  }

  // ---- what the live source tells us -----------------------------------------------------------------------

  /** The sessions to follow now. Others are forgotten. */
  track(sessions: readonly TrackedSession[]): void {
    const wanted = new Set(sessions.map((s) => s.sid).filter(isSessionId));
    for (const sid of [...this.#sessions.keys()]) {
      if (wanted.has(sid)) continue;
      const gone = this.#sessions.get(sid);
      this.#sessions.delete(sid);
      if (gone !== undefined && gone.nodesSig !== '[]') this.#o.onFlow(sid, []);
    }
    let added = false;
    for (const s of sessions) {
      if (!isSessionId(s.sid)) continue;
      let t = this.#sessions.get(s.sid);
      if (t === undefined) {
        t = { sid: s.sid, cwd: s.cwd, flow: new SessionFlow(), projectDir: null, name: 'terminal', state: 'unknown', main: null, readers: new Map(), seen: new Map(), nodesSig: '[]', sessionSig: '', since: this.#now() };
        this.#sessions.set(s.sid, t);
        added = true;
      }
      t.name = s.name ?? t.name;
      t.state = s.state ?? t.state;
      if (t.projectDir === null) {
        t.projectDir = this.#findProjectDir(t);
        if (t.projectDir !== null) added = true;
      }
    }
    if (added) {
      for (const t of this.#sessions.values()) if (t.projectDir !== null && t.main === null) this.#scan(t);
      this.#refreshWatches();
    }
    for (const t of this.#sessions.values()) this.#publish(t, false);
    this.#armFind();
  }

  /**
   * A session seen before its transcript exists (a terminal that just started) is looked for again soon: Claude
   * Code creates the file with the first message, and waiting for the next question or the slow rescan would
   * show its subagents tens of seconds late. Cheap: one `existsSync` per waiting session, for a short while.
   */
  #armFind(): void {
    if (this.#findTimer !== null) return;
    const waiting = [...this.#sessions.values()].some((t) => t.projectDir === null && this.#now() - t.since < FIND_FOR_MS);
    if (!waiting) return;
    this.#findTimer = setTimeout(() => {
      this.#findTimer = null;
      let found = false;
      for (const t of this.#sessions.values()) {
        if (t.projectDir !== null || this.#now() - t.since >= FIND_FOR_MS) continue;
        t.projectDir = this.#findProjectDir(t);
        if (t.projectDir === null) continue;
        found = true;
        this.#scan(t);
      }
      if (found) this.#refreshWatches();
      this.#armFind();
    }, FIND_EVERY_MS);
    this.#findTimer.unref();
  }

  /** The terminal's name and state (the root of the tree shows them; a waiting tool means "asks permission"). */
  setTerminal(sid: string, name: string, state: TerminalState): void {
    const t = this.#sessions.get(sid);
    if (t === undefined) return;
    if (t.name === name && t.state === state) return;
    t.name = name;
    t.state = state;
    this.#publish(t, false);
  }

  hasLiveWork(sid: string): boolean {
    const t = this.#sessions.get(sid);
    return t !== undefined && t.flow.hasLiveWork(this.#context(t));
  }

  terminalLine(sid: string, state?: TerminalState): string | null {
    const t = this.#sessions.get(sid);
    return t === undefined ? null : t.flow.terminalLine(state ?? t.state, this.#now());
  }

  /** Every tree, by session id (for the snapshot). */
  snapshot(): Record<string, readonly FlowNode[]> {
    const result: Record<string, readonly FlowNode[]> = {};
    for (const t of this.#sessions.values()) {
      const nodes = t.flow.nodes(this.#context(t));
      if (nodes.length > 0) result[t.sid] = nodes;
    }
    return result;
  }

  close(): void {
    if (this.#timer !== null) clearInterval(this.#timer);
    this.#timer = null;
    if (this.#findTimer !== null) clearTimeout(this.#findTimer);
    this.#findTimer = null;
    this.#watcher.close();
    this.#sessions.clear();
  }

  // ---- finding and reading files ---------------------------------------------------------------------------

  #context(t: Tracked): FlowContext {
    return { now: this.#now(), terminalName: t.name, terminalState: t.state };
  }

  #findProjectDir(t: Tracked): string | null {
    const root = this.#projectsDir;
    const file = `${t.sid}.jsonl`;
    if (t.cwd !== null) {
      const guess = path.join(root, projectFolderName(t.cwd));
      if (existsSync(path.join(guess, file))) return guess;
    }
    // The session may be in a folder with another name (a worktree, a long path): look at the names once in a while.
    const now = this.#now();
    if (this.#folderListing === null || now - this.#folderListing.at > 5_000) {
      let names: string[] = [];
      try {
        names = readdirSync(root);
      } catch {
        // no projects folder yet
      }
      this.#folderListing = { at: now, names };
    }
    for (const name of this.#folderListing.names) {
      if (existsSync(path.join(root, name, file))) return path.join(root, name);
    }
    return null;
  }

  /** Reads everything that exists for one session (a first look, a new folder or the slow rescan). */
  #scan(t: Tracked): void {
    if (t.projectDir === null) return;
    this.#readMain(t);
    const base = path.join(t.projectDir, t.sid);
    let agentFiles = 0;
    const walk = (folder: string, depth: number): void => {
      let entries;
      try {
        entries = readdirSync(folder, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const full = path.join(folder, entry.name);
        if (entry.isDirectory()) {
          if (depth < MAX_WALK_DEPTH && !SKIP_DIRS.has(entry.name)) walk(full, depth + 1);
        } else if (entry.isFile() && agentFiles++ < MAX_AGENT_FILES * 3) {
          this.#readFile(t, full);
        }
      }
    };
    walk(base, 0);
    this.#publish(t, true);
  }

  #folders(t: Tracked): string[] {
    if (t.projectDir === null) return [];
    const result = [t.projectDir];
    const walk = (folder: string, depth: number): void => {
      let entries;
      try {
        entries = readdirSync(folder, { withFileTypes: true });
      } catch {
        return;
      }
      result.push(folder);
      for (const entry of entries) {
        if (entry.isDirectory() && depth < MAX_WALK_DEPTH && !SKIP_DIRS.has(entry.name)) walk(path.join(folder, entry.name), depth + 1);
      }
    };
    walk(path.join(t.projectDir, t.sid), 0);
    return result;
  }

  #refreshWatches(): void {
    const all = new Set<string>();
    for (const t of this.#sessions.values()) for (const folder of this.#folders(t)) all.add(folder);
    this.#watcher.watchFolders([...all]);
  }

  #owner(file: string): Tracked | null {
    for (const t of this.#sessions.values()) {
      if (t.projectDir === null) continue;
      if (file === path.join(t.projectDir, `${t.sid}.jsonl`) || file.startsWith(path.join(t.projectDir, t.sid) + path.sep)) return t;
    }
    return null;
  }

  #changed(paths: ReadonlySet<string>): void {
    const touched = new Set<Tracked>();
    for (const file of paths) {
      const t = this.#owner(file);
      if (t === null) continue;
      this.#readFile(t, file);
      touched.add(t);
    }
    for (const t of touched) this.#publish(t, true);
  }

  #newFolder(folder: string): void {
    // A new session folder, `subagents/` or a workflow run: watch it and read what is already inside.
    const t = this.#owner(path.join(folder, 'x'));
    if (t === null) return; // a folder of a session we do not follow
    this.#scan(t);
    this.#refreshWatches();
  }

  #rescanAll(): void {
    for (const t of this.#sessions.values()) {
      if (t.projectDir === null) {
        t.projectDir = this.#findProjectDir(t);
        if (t.projectDir === null) continue;
      }
      this.#scan(t);
    }
    this.#refreshWatches();
  }

  #readMain(t: Tracked): void {
    if (t.projectDir === null) return;
    t.main ??= new LineReader(path.join(t.projectDir, `${t.sid}.jsonl`), { tailBytes: MAIN_TAIL_BYTES });
    for (let i = 0; i < 8; i++) {
      const batch = t.main.read();
      t.flow.applyMain(batch.lines.flatMap((line) => parseTranscriptLine(line)));
      if (!batch.more) break;
    }
  }

  /** Reads one file according to where it sits under `<project>/<sid>/`. */
  #readFile(t: Tracked, file: string): void {
    if (t.projectDir === null) return;
    if (file === path.join(t.projectDir, `${t.sid}.jsonl`)) {
      this.#readMain(t);
      return;
    }
    const rel = path.relative(path.join(t.projectDir, t.sid), file).split(path.sep);
    // subagents/agent-<id>.jsonl | .meta.json
    // subagents/workflows/<run>/agent-<id>.jsonl | .meta.json | journal.jsonl
    // workflows/<run>.json
    if (rel[0] === 'subagents' && rel.length === 2) {
      this.#readAgentFile(t, file, null, rel[1] ?? '');
      return;
    }
    if (rel[0] === 'subagents' && rel[1] === 'workflows' && rel.length === 4) {
      const run = safeId(rel[2]);
      if (run === null) return;
      if (rel[3] === 'journal.jsonl') this.#readJournal(t, file, run);
      else this.#readAgentFile(t, file, run, rel[3] ?? '');
      return;
    }
    if (rel[0] === 'workflows' && rel.length === 2 && (rel[1] ?? '').endsWith('.json')) this.#readRunSummary(t, file);
  }

  #stat(file: string): { readonly mtimeMs: number; readonly birthMs: number | null; readonly size: number } | null {
    try {
      const s = statSync(file);
      return { mtimeMs: s.mtimeMs, birthMs: s.birthtimeMs > 0 ? s.birthtimeMs : null, size: s.size };
    } catch {
      return null;
    }
  }

  /** The small json file, unless it has not changed since the last read. */
  #smallJson(t: Tracked, file: string): { readonly text: string; readonly mtimeMs: number; readonly birthMs: number | null } | null {
    const stat = this.#stat(file);
    if (stat === null || stat.size > MAX_JSON_BYTES) return null;
    const signature = `${String(stat.mtimeMs)}:${String(stat.size)}`;
    if (t.seen.get(file) === signature) return null;
    try {
      const text = readFileSync(file, 'utf8');
      t.seen.set(file, signature);
      return { text, mtimeMs: stat.mtimeMs, birthMs: stat.birthMs };
    } catch {
      return null;
    }
  }

  #readAgentFile(t: Tracked, file: string, runId: string | null, name: string): void {
    const meta = /^agent-([A-Za-z0-9]{1,64})\.meta\.json$/.exec(name);
    const transcript = /^agent-([A-Za-z0-9]{1,64})\.jsonl$/.exec(name);
    if (meta?.[1] !== undefined) {
      const agentId = meta[1];
      const json = this.#smallJson(t, file);
      const parsed = json === null ? null : parseAgentMeta(json.text);
      if (json === null || parsed === null) return;
      t.flow.applyAgentMeta(agentId, runId, parsed, { birthMs: json.birthMs, mtimeMs: json.mtimeMs });
    } else if (transcript?.[1] !== undefined) {
      const agentId = transcript[1];
      let reader = t.readers.get(file);
      if (reader === undefined) {
        reader = new LineReader(file, { tailBytes: AGENT_TAIL_BYTES });
        t.readers.set(file, reader);
      }
      const stat = this.#stat(file);
      for (let i = 0; i < 4; i++) {
        const batch = reader.read();
        t.flow.applyAgentRows(agentId, runId, batch.lines.flatMap((line) => parseTranscriptLine(line, { lite: true })), stat?.mtimeMs ?? null);
        if (!batch.more) break;
      }
    }
  }

  #readJournal(t: Tracked, file: string, runId: string): void {
    let reader = t.readers.get(file);
    if (reader === undefined) {
      reader = new LineReader(file);
      t.readers.set(file, reader);
    }
    const events: JournalEvent[] = [];
    for (let i = 0; i < 4; i++) {
      const batch = reader.read();
      for (const line of batch.lines) {
        const event = parseJournalLine(line);
        if (event !== null) events.push(event);
      }
      if (!batch.more) break;
    }
    if (events.length > 0) t.flow.applyJournal(runId, events, this.#now());
  }

  #readRunSummary(t: Tracked, file: string): void {
    const json = this.#smallJson(t, file);
    const summary = json === null ? null : parseRunSummary(json.text);
    if (summary !== null) t.flow.applyRunSummary(summary);
  }

  // ---- telling the others ----------------------------------------------------------------------------------

  #publish(t: Tracked, sessionMayHaveChanged: boolean): void {
    const context = this.#context(t);
    const nodes = t.flow.nodes(context);
    const sig = JSON.stringify(nodes);
    if (sig !== t.nodesSig) {
      t.nodesSig = sig;
      this.#o.onFlow(t.sid, nodes);
    }
    if (!sessionMayHaveChanged) return;
    const session = `${t.flow.terminalLine(t.state, context.now) ?? ''}|${t.flow.hasLiveWork(context) ? '1' : '0'}`;
    if (session !== t.sessionSig) {
      t.sessionSig = session;
      this.#o.onSession(t.sid);
    }
  }
}
