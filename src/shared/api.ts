// Shapes that travel between the server and the browser (JSON and server-sent events).
import type { CompareSummary } from './compare.ts';
import type { FlowNode } from './flow.ts';
import type { TerminalState } from './state.ts';
import type { WaitView } from './waits.ts';

/** One terminal as the dashboard shows it. */
export interface TerminalView {
  readonly id: string;
  readonly name: string;
  readonly project: string;
  readonly branch: string | null;
  readonly state: TerminalState;
  /** When the state last changed (ms since the epoch, UTC). */
  readonly sinceMs: number;
  /** The last line of what the terminal said or asked, already sanitized and trimmed. */
  readonly lastLine: string | null;
}

/** A terminal whose hooks cannot run, so it cannot be answered from here (the hook guard noticed). */
export interface NodeNotice {
  readonly id: string;
  readonly reason: 'node';
  /** The Node version that terminal has, or null when there is none or it could not be read. */
  readonly node: string | null;
}

/** GET /api/state and the `snapshot` event. */
export interface Snapshot {
  readonly epoch: string;
  readonly seq: number;
  /** Demo mode: every terminal on screen is invented. */
  readonly demo: boolean;
  readonly terminals: readonly TerminalView[];
  /** The flow tree of each terminal that has one, by terminal id. */
  readonly flows: Readonly<Record<string, readonly FlowNode[]>>;
  /** Open waits: what terminals are asking and can be answered from here. */
  readonly waits: readonly WaitView[];
  /** The states each terminal went through today, oldest first: the lanes of the day. */
  readonly history: Readonly<Record<string, readonly HistorySegment[]>>;
  /** What this run lets the page do. In demo mode and with --view-only nothing writes. */
  readonly can: Capabilities;
  /** How the watcher is doing: the page may say so when it is not `ok`. */
  readonly health: SourceHealth;
  /** The Compare view: offers of the critical-thinking plugin. */
  readonly compare: CompareSummary;
  /** Terminals that cannot be answered from here, with why (today: their Node is too old). */
  readonly notices: readonly NodeNotice[];
}

/** One stretch of a lane: the terminal was in `state` from `fromMs` until the next stretch (or now). */
export interface HistorySegment {
  readonly state: TerminalState;
  readonly fromMs: number;
}

/** What the page may do: answer a wait, open a terminal. */
export interface Capabilities {
  readonly answer: boolean;
  readonly open: boolean;
}

export const SOURCE_HEALTH = ['ok', 'starting', 'no_claude', 'failing', 'demo'] as const;
export type SourceHealth = (typeof SOURCE_HEALTH)[number];

/** SSE `flow`: the whole tree of one terminal (it is small), or `removed` when it is gone. */
export interface FlowEvent {
  readonly id: string;
  readonly nodes: readonly FlowNode[];
  readonly removed?: true;
}

/** SSE `terminal`: what changed in one terminal (every field the first time it appears). */
export interface TerminalEvent {
  readonly id: string;
  readonly changes: Partial<TerminalView>;
  readonly removed?: true;
}

export const EVENT_TYPES = ['hello', 'snapshot', 'terminal', 'flow', 'health', 'wait', 'wait_closed', 'compare', 'notices', 'shutdown'] as const;
export type EventType = (typeof EVENT_TYPES)[number];

/** Error body of every rejected request. */
export interface ApiError {
  readonly error: string;
  readonly message: string;
}
