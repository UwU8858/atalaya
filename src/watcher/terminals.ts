// The live list of terminals, in memory only. It joins what `claude agents` says (the official source), the
// hint of Claude Code's own session registry (immediate, but unofficial) and what the transcripts know
// (last line, background work), classifies each terminal, and reports only what changed.
//
// Rules that matter:
//  - The official answer wins over an older hint; a hint newer than the last official answer is used until
//    the next query confirms or corrects it.
//  - An empty list when terminals were alive is not believed the first time (an update or a half-written
//    answer would make every terminal "disappear"); a second empty answer in a row is.
import path from 'node:path';
import type { TerminalEvent, TerminalView } from '../shared/api.ts';
import type { TerminalState } from '../shared/state.ts';
import { sanitize } from '../util/sanitize.ts';
import type { Agent, AgentsReading } from './agents.ts';
import { classify, type ClassifiableEntry } from './classifier.ts';
import type { GitInfo } from './git-info.ts';
import { normalizedStatus, type RegistryEntry } from './registry.ts';

/** What the terminal list needs to know from the transcripts. */
export interface TranscriptFacts {
  hasLiveWork(sid: string): boolean;
  /** One line about what the terminal is doing, given the state it is in now. */
  terminalLine(sid: string, state: TerminalState): string | null;
  /** A hook said the permission being asked is a plan approval (the hooks arrive in a later stage). */
  planPending?(sid: string): boolean;
}

/** Longest name, project or branch shown. */
const LABEL_MAX = 200;

interface TerminalsOptions {
  readonly now: () => number;
  readonly onChange: (event: TerminalEvent) => void;
  readonly gitInfo: (cwd: string | null) => GitInfo;
  readonly facts: TranscriptFacts;
}

interface Observation extends ClassifiableEntry {
  /** When this was observed (ms since the epoch). */
  readonly ts: number;
}

interface Rec {
  readonly sid: string;
  name: string | null;
  cwd: string | null;
  pid: number | null;
  procStart: string | null;
  official: Observation | null;
  hint: Observation | null;
  registry: RegistryEntry | null;
  state: TerminalState;
  since: number;
  published: TerminalView | null;
}

interface QueryResult {
  readonly known: number;
  /** Terminals whose entry Atalaya did not fully understand. */
  readonly unrecognized: number;
}

export class Terminals {
  readonly #o: TerminalsOptions;
  readonly #records = new Map<string, Rec>();
  #emptyInARow = 0;

  constructor(options: TerminalsOptions) {
    this.#o = options;
  }

  // ---- input -----------------------------------------------------------------------------------------------

  /** An answer of `claude agents --json --all`, with the registry read at the same moment. */
  applyQuery(reading: AgentsReading, registry: ReadonlyMap<string, RegistryEntry>, ts: number): QueryResult {
    let unrecognized = 0;
    const seen = new Set<string>();
    const touched: Rec[] = [];
    for (const agent of reading.agents) {
      seen.add(agent.sessionId);
      let rec = this.#records.get(agent.sessionId);
      rec ??= this.#create(agent.sessionId);
      this.#absorb(rec, agent, registry.get(agent.sessionId) ?? null, ts);
      if (this.#recalculate(rec)) unrecognized++;
      touched.push(rec);
    }
    if (reading.agents.length === 0 && this.#records.size > 0 && this.#emptyInARow === 0) {
      this.#emptyInARow = 1;
      return { known: this.#records.size, unrecognized };
    }
    this.#emptyInARow = reading.agents.length === 0 ? this.#emptyInARow + 1 : 0;
    for (const sid of [...this.#records.keys()]) {
      if (seen.has(sid)) continue;
      const rec = this.#records.get(sid);
      this.#records.delete(sid);
      if (rec?.published !== null && rec !== undefined) this.#o.onChange({ id: sid, changes: {}, removed: true });
    }
    for (const rec of touched) this.#publish(rec);
    return { known: this.#records.size, unrecognized };
  }

  /** The registry file of a terminal changed: use it right away if it is newer than the last official answer. */
  applyHint(entry: RegistryEntry): boolean {
    const rec = this.#records.get(entry.sessionId);
    if (rec?.official === null || rec === undefined) return false;
    const now = this.#o.now();
    const ts = Math.min(entry.statusUpdatedAt ?? now, now);
    if (ts <= rec.official.ts) return false;
    rec.registry = entry;
    rec.hint = { kind: rec.official.kind, status: normalizedStatus(entry.status), state: rec.official.state, waitingFor: entry.waitingFor, ts };
    rec.name = entry.name ?? rec.name;
    const before = rec.state;
    this.#recalculate(rec);
    this.#publish(rec);
    return rec.state !== before;
  }

  /** The transcripts say something new about this terminal (a workflow started, a new last line). */
  reclassify(sid: string): void {
    const rec = this.#records.get(sid);
    if (rec === undefined) return;
    this.#recalculate(rec);
    this.#publish(rec);
  }

  // ---- output ----------------------------------------------------------------------------------------------

  list(): TerminalView[] {
    return [...this.#records.values()].map((rec) => this.#view(rec)).sort((a, b) => a.id.localeCompare(b.id));
  }

  /** One terminal as the page shows it. */
  view(sid: string): TerminalView | null {
    const rec = this.#records.get(sid);
    return rec === undefined ? null : this.#view(rec);
  }

  knows(sid: string): boolean {
    return this.#records.has(sid);
  }

  /** Sessions to follow in the transcripts. */
  sessions(): { readonly sid: string; readonly cwd: string | null; readonly name: string; readonly state: TerminalState }[] {
    return [...this.#records.values()].map((rec) => ({ sid: rec.sid, cwd: rec.cwd, name: this.#view(rec).name, state: rec.state }));
  }

  /** Processes to check for being alive without asking `claude`. */
  processes(): { readonly sid: string; readonly pid: number; readonly procStart: string | null }[] {
    const result: { sid: string; pid: number; procStart: string | null }[] = [];
    for (const rec of this.#records.values()) if (rec.pid !== null) result.push({ sid: rec.sid, pid: rec.pid, procStart: rec.procStart });
    return result;
  }

  /** Is any terminal waiting for a person? (The watcher looks more often then.) */
  hasWaiting(): boolean {
    for (const rec of this.#records.values()) {
      if (rec.state === 'needs_permission' || rec.state === 'asking' || rec.state === 'plan_pending' || rec.state === 'waits_in_terminal') return true;
    }
    return false;
  }

  // ---- inside ----------------------------------------------------------------------------------------------

  #create(sid: string): Rec {
    const rec: Rec = { sid, name: null, cwd: null, pid: null, procStart: null, official: null, hint: null, registry: null, state: 'unknown', since: this.#o.now(), published: null };
    this.#records.set(sid, rec);
    return rec;
  }

  #absorb(rec: Rec, agent: Agent, registry: RegistryEntry | null, ts: number): void {
    rec.name = agent.name ?? registry?.name ?? rec.name;
    rec.cwd = agent.cwd ?? registry?.cwd ?? rec.cwd;
    rec.pid = agent.pid;
    rec.procStart = registry?.procStart ?? null;
    rec.registry = registry;
    rec.official = { kind: agent.kind, status: agent.status, state: agent.state, waitingFor: agent.waitingFor, ts };
    // A hint older than this answer is worth nothing now.
    if (rec.hint !== null && rec.hint.ts <= ts) rec.hint = null;
  }

  #effective(rec: Rec): Observation | null {
    if (rec.hint !== null && (rec.official === null || rec.hint.ts > rec.official.ts)) return rec.hint;
    return rec.official;
  }

  /** Reclassifies; true when the entry has something Atalaya does not understand. */
  #recalculate(rec: Rec): boolean {
    const entry = this.#effective(rec);
    if (entry === null) return false;
    const now = this.#o.now();
    const result = classify(entry, { now, planPending: this.#o.facts.planPending?.(rec.sid) ?? false, backgroundWork: this.#o.facts.hasLiveWork(rec.sid) });
    if (result.state !== rec.state) {
      let since = now;
      if (entry === rec.hint) since = entry.ts;
      else if (rec.registry?.statusUpdatedAt != null && normalizedStatus(rec.registry.status) === entry.status) since = rec.registry.statusUpdatedAt;
      rec.state = result.state;
      rec.since = Math.min(since, now);
    }
    return result.unrecognized;
  }

  #view(rec: Rec): TerminalView {
    const git = this.#o.gitInfo(rec.cwd);
    const cwdName = rec.cwd === null ? null : path.basename(rec.cwd);
    return {
      id: rec.sid,
      // A name, a folder and a branch are text other programs chose (a cloned repository names its own branch): cleaned
      // like everything else that reaches the screen.
      name: sanitize(rec.name, LABEL_MAX, true) ?? sanitize(cwdName, LABEL_MAX, true) ?? rec.sid.slice(0, 8),
      project: sanitize(git.project, LABEL_MAX, true) ?? sanitize(cwdName, LABEL_MAX, true) ?? '',
      branch: sanitize(git.branch, LABEL_MAX, true),
      state: rec.state,
      sinceMs: rec.since,
      lastLine: this.#o.facts.terminalLine(rec.sid, rec.state),
    };
  }

  #publish(rec: Rec): void {
    const view = this.#view(rec);
    const before = rec.published;
    rec.published = view;
    if (before === null) {
      this.#o.onChange({ id: rec.sid, changes: view });
      return;
    }
    const changes: { -readonly [K in keyof TerminalView]?: TerminalView[K] } = {};
    let any = false;
    for (const key of Object.keys(view) as (keyof TerminalView)[]) {
      if (before[key] !== view[key]) {
        (changes as { [key: string]: unknown })[key] = view[key];
        any = true;
      }
    }
    if (any) this.#o.onChange({ id: rec.sid, changes });
  }
}
