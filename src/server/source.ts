// Where the terminals come from. The server only knows this small interface:
//  - the demo source (invented data, never touches Claude Code);
//  - the live source (watcher.ts: `claude agents`, the session registry and the transcripts);
//  - the empty source (what `createEmptySource` returns: nothing to show).
import type { FlowEvent, SourceHealth, TerminalEvent, TerminalView } from '../shared/api.ts';
import type { FlowNode } from '../shared/flow.ts';
import type { Launcher } from '../actions/open.ts';
import type { TerminalState } from '../shared/state.ts';

export interface StateSource {
  /** True when every terminal is invented. */
  readonly demo: boolean;
  /** How the watching itself is doing. */
  health(): SourceHealth;
  terminals(): readonly TerminalView[];
  /** The flow tree of each terminal that has one, by terminal id. */
  flows(): Readonly<Record<string, readonly FlowNode[]>>;
  /** The state the list has for a terminal now (null when it is not known). */
  stateOf?(sessionId: string): TerminalState | null;
  /**
   * Something happened to a session (a hook spoke): classify its terminal again and, when `urgent`, look at
   * `claude agents` soon. Cheap; the watcher spaces the real queries itself.
   */
  poke?(sessionId: string | null, urgent: boolean): void;
  /** Runs `claude` to open a terminal (live source only). */
  readonly launcher?: Launcher;
  /** Starts producing changes; `onChange` and `onFlow` are called for each one. */
  start(onChange: (event: TerminalEvent) => void, onFlow: (event: FlowEvent) => void): void;
  stop(): void;
}

export function createEmptySource(): StateSource {
  return {
    demo: false,
    health: () => 'ok',
    terminals: () => [],
    flows: () => ({}),
    start: () => undefined,
    stop: () => undefined,
  };
}
