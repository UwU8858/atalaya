// The real source: joins the lookout (`claude agents`, the session registry), the terminal list and the flow
// tracker (transcripts) behind the small StateSource interface the server knows. Nothing is stored on disk.
import { mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import type { FlowEvent, SourceHealth, TerminalEvent } from '../shared/api.ts';
import type { FlowNode } from '../shared/flow.ts';
import type { StateSource } from '../server/source.ts';
import { FlowTracker } from '../flows/tracker.ts';
import { Claude } from './claude.ts';
import { GitInfoCache } from './git-info.ts';
import { Lookout, type LookoutStats, type LookoutTimings } from './lookout.ts';
import { Terminals } from './terminals.ts';

export interface LiveOptions {
  /** Home folder (default: the user's). Claude Code's own folder is `<home>/.claude`. */
  readonly home?: string;
  readonly claudeDir?: string;
  /** Show only the terminals started under this folder (passed to `claude agents --cwd`). */
  readonly onlyUnder?: string;
  /** An already resolved `claude` executable (tests and overrides). */
  readonly claudeExecutable?: string | null;
  readonly now?: () => number;
  readonly timings?: Partial<LookoutTimings>;
  readonly flowWaitMs?: number;
  readonly flowMaxMs?: number;
  readonly flowRescanMs?: number;
  /** A hook said this terminal's pending permission is a plan (set by the server once hooks run). */
  readonly planPending?: (sessionId: string) => boolean;
}

export interface LiveSource extends StateSource {
  readonly lookoutStats: () => LookoutStats | null;
}

export function underFolder(base: string): (cwd: string | null) => boolean {
  const root = path.resolve(base);
  return (cwd) => cwd !== null && (cwd === root || cwd.startsWith(root + path.sep));
}

export function createLiveSource(options: LiveOptions = {}): LiveSource {
  const home = options.home ?? homedir();
  const claudeDir = options.claudeDir ?? path.join(home, '.claude');
  const now = options.now ?? Date.now;
  const accept = options.onlyUnder === undefined ? undefined : underFolder(options.onlyUnder);
  let terminals: Terminals | null = null;
  let tracker: FlowTracker | null = null;
  let lookout: Lookout | null = null;
  let scratch: string | null = null;
  let claudeRef: Claude | null = null;
  let started = false;

  return {
    demo: false,
    health: (): SourceHealth => lookout?.health ?? 'starting',
    terminals: () => terminals?.list() ?? [],
    flows: (): Readonly<Record<string, readonly FlowNode[]>> => tracker?.snapshot() ?? {},
    lookoutStats: () => lookout?.stats ?? null,
    stateOf: (sid) => terminals?.view(sid)?.state ?? null,
    poke(sid: string | null, urgent: boolean): void {
      if (sid !== null) terminals?.reclassify(sid);
      lookout?.request(urgent ? 'manual' : 'flap', urgent);
    },
    launcher: { run: (args, cwd) => claudeRef?.open(args, cwd) ?? Promise.resolve(null) },
    start(onChange: (event: TerminalEvent) => void, onFlow: (event: FlowEvent) => void): void {
      if (started) return;
      started = true;
      // `claude agents` reads the `.claude/` of the folder it runs in: it runs in an empty one of our own.
      scratch = mkdtempSync(path.join(tmpdir(), 'atalaya-'));
      const claude = new Claude({ home, cwd: scratch, ...(options.claudeExecutable === undefined ? {} : { executable: options.claudeExecutable }) });
      claudeRef = claude;
      const git = new GitInfoCache(now);
      const flowTracker = new FlowTracker({
        claudeDir,
        now,
        onFlow: (sid, nodes) => {
          onFlow({ id: sid, nodes });
        },
        onSession: (sid) => {
          terminals?.reclassify(sid);
        },
        ...(options.flowWaitMs === undefined ? {} : { waitMs: options.flowWaitMs }),
        ...(options.flowMaxMs === undefined ? {} : { maxMs: options.flowMaxMs }),
        ...(options.flowRescanMs === undefined ? {} : { rescanMs: options.flowRescanMs }),
      });
      const list = new Terminals({
        now,
        gitInfo: (cwd) => git.read(cwd),
        facts: {
          hasLiveWork: (sid) => flowTracker.hasLiveWork(sid),
          terminalLine: (sid, state) => flowTracker.terminalLine(sid, state),
          ...(options.planPending === undefined ? {} : { planPending: options.planPending }),
        },
        onChange: (event) => {
          onChange(event);
          if (event.removed === true) return;
          const view = terminals?.view(event.id);
          if (view !== null && view !== undefined) flowTracker.setTerminal(view.id, view.name, view.state);
        },
      });
      tracker = flowTracker;
      terminals = list;
      lookout = new Lookout({
        ask: () => claude.agents(options.onlyUnder),
        terminals: list,
        claudeDir,
        now,
        ...(accept === undefined ? {} : { accept }),
        ...(options.timings === undefined ? {} : { timings: options.timings }),
        onQuery: () => {
          flowTracker.track(list.sessions());
        },
      });
      lookout.start();
    },
    stop(): void {
      lookout?.stop();
      tracker?.close();
      lookout = null;
      claudeRef = null;
      tracker = null;
      terminals = null;
      started = false;
      if (scratch !== null) rmSync(scratch, { recursive: true, force: true });
      scratch = null;
    },
  };
}
