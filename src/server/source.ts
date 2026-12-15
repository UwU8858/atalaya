// Where the terminals come from. The server only knows this small interface:
//  - the demo source (invented data, never touches Claude Code);
//  - the live source (watcher.ts: `claude agents`, the session registry and the transcripts);
//  - the empty source (what `createEmptySource` returns: nothing to show).
import type { FlowEvent, SourceHealth, TerminalEvent, TerminalView } from '../shared/api.ts';
import type { FlowNode } from '../shared/flow.ts';

export interface StateSource {
  /** True when every terminal is invented. */
  readonly demo: boolean;
  /** How the watching itself is doing. */
  health(): SourceHealth;
  terminals(): readonly TerminalView[];
  /** The flow tree of each terminal that has one, by terminal id. */
  flows(): Readonly<Record<string, readonly FlowNode[]>>;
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
