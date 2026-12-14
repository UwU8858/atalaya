// Shapes that travel between the server and the browser (JSON and server-sent events).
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
}

/** SSE `terminal`: what changed in one terminal (every field the first time it appears). */
export interface TerminalEvent {
  readonly id: string;
  readonly changes: Partial<TerminalView>;
  readonly removed?: true;
}

export const EVENT_TYPES = ['hello', 'snapshot', 'terminal', 'shutdown'] as const;
export type EventType = (typeof EVENT_TYPES)[number];

/** Error body of every rejected request. */
export interface ApiError {
  readonly error: string;
  readonly message: string;
}
