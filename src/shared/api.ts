// Shapes that travel between the server and the browser (JSON and server-sent events).
import type { FlowNode } from './flow.ts';
import type { TerminalState } from './state.ts';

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

/** GET /api/state and the `snapshot` event. */
export interface Snapshot {
  readonly epoch: string;
  readonly seq: number;
  /** Demo mode: every terminal on screen is invented. */
  readonly demo: boolean;
  readonly terminals: readonly TerminalView[];
  /** The flow tree of each terminal that has one, by terminal id. */
  readonly flows: Readonly<Record<string, readonly FlowNode[]>>;
  /** How the watcher is doing: the page may say so when it is not `ok`. */
  readonly health: SourceHealth;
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

export const EVENT_TYPES = ['hello', 'snapshot', 'terminal', 'flow', 'health', 'shutdown'] as const;
export type EventType = (typeof EVENT_TYPES)[number];

/** Error body of every rejected request. */
export interface ApiError {
  readonly error: string;
  readonly message: string;
}
