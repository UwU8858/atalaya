// The eight states a terminal can show, plus `unknown` for anything Atalaya does not understand.
// Plain strings on purpose: they travel as JSON and the UI translates them (English and Spanish).

export const TERMINAL_STATES = [
  'working',
  'needs_permission',
  'asking',
  'plan_pending',
  'waits_in_terminal',
  'ready',
  'stopped',
  'failed',
  'unknown',
] as const;

export type TerminalState = (typeof TERMINAL_STATES)[number];

export function isTerminalState(value: unknown): value is TerminalState {
  return typeof value === 'string' && (TERMINAL_STATES as readonly string[]).includes(value);
}

/** States in which the terminal is waiting for a person ("N are waiting for you"). */
export const WAITING_FOR_YOU: ReadonlySet<TerminalState> = new Set<TerminalState>([
  'needs_permission',
  'asking',
  'plan_pending',
  'waits_in_terminal',
]);
