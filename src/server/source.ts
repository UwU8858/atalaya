// Where the terminals come from. The server only knows this small interface:
//  - the demo source (invented data, never touches Claude Code);
//  - the empty source (used until the real watcher is wired in).
import type { TerminalEvent, TerminalView } from '../shared/api.ts';

export interface StateSource {
  /** True when every terminal is invented. */
  readonly demo: boolean;
  terminals(): readonly TerminalView[];
  /** Starts producing changes; `onChange` is called for each one. */
  start(onChange: (event: TerminalEvent) => void): void;
  stop(): void;
}

export function createEmptySource(): StateSource {
  return {
    demo: false,
    terminals: () => [],
    start: () => undefined,
    stop: () => undefined,
  };
}
