// Where the terminals come from. The server only knows this small interface:
//  - the demo source (invented data, never touches Claude Code);
//  - the live source (watcher.ts: `claude agents`, the session registry and the transcripts);
//  - the empty source (what `createEmptySource` returns: nothing to show).
import type { EventType, FlowEvent, HistorySegment, NodeNotice, SourceHealth, TerminalEvent, TerminalView } from '../shared/api.ts';
import type { WaitClosedEvent, WaitView } from '../shared/waits.ts';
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
  /** Demo only: invented earlier stretches of each lane of the day (the live source starts from what it sees). */
  history?(): Readonly<Record<string, readonly HistorySegment[]>>;
  /** Demo only: invented waits to show. They can never be answered (the server does not write in demo mode). */
  waits?(): readonly WaitView[];
  /** Demo only: an invented terminal whose Node is too old, to show the note. */
  notices?(): readonly NodeNotice[];
  /** Starts producing changes; `onChange` and `onFlow` are called for each one, `onWait` for invented waits (demo). */
  start(
    onChange: (event: TerminalEvent) => void,
    onFlow: (event: FlowEvent) => void,
    onWait?: (type: Extract<EventType, 'wait' | 'wait_closed'>, data: WaitView | WaitClosedEvent) => void,
  ): void;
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
