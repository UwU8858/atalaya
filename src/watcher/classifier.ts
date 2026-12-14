// Classification rule, free of side effects: it takes what `claude agents` said plus what other sources
// know (a hook may say a plan is pending; the last turn may have left background work running) and returns
// the state shown for the terminal.
//
// The essential rule: ALWAYS look at `status` first. After Esc, a denied permission, requested plan changes
// or a stop, Claude Code leaves `state: working` with `status: idle`; reading only `state` would wrongly
// report "working".
import type { TerminalState } from '../shared/state.ts';
import { KNOWN_WAITING } from './agents.ts';

/** What matters of an `agents` entry (or of a registry hint). */
export interface ClassifiableEntry {
  readonly kind: string;
  readonly status: string | null;
  readonly state: string | null;
  readonly waitingFor: string | null;
}

/** What is known from other sources. */
export interface ClassificationContext {
  /** Current time, ms since the epoch. */
  readonly now: number;
  /** A hook reported that the pending permission is a plan approval. */
  readonly planPending: boolean;
  /** The last turn left background tasks or a workflow running even though the main turn ended. */
  readonly backgroundWork: boolean;
}

export interface Classification {
  readonly state: TerminalState;
  /** Something in the entry is not understood: counts toward a "format changed" warning. */
  readonly unrecognized: boolean;
}

export function classify(entry: ClassifiableEntry, context: ClassificationContext): Classification {
  const ok = (state: TerminalState, unrecognized = false): Classification => ({ state, unrecognized });
  if (entry.status === 'busy') return ok('working');
  if (entry.status === 'waiting') {
    switch (entry.waitingFor) {
      case 'permission prompt':
        // A pending plan is also a permission prompt; only a hook can tell which one it is.
        return ok(context.planPending ? 'plan_pending' : 'needs_permission');
      case 'input needed':
        return ok('asking');
      default:
        // dialog open, sandbox request, worker request or something new: it is answered in its own terminal.
        return ok('waits_in_terminal', entry.waitingFor !== null && !KNOWN_WAITING.has(entry.waitingFor));
    }
  }
  if (entry.status === 'idle') {
    // A workflow keeps running even though the main turn already ended.
    return ok(context.backgroundWork ? 'working' : 'ready');
  }
  if (entry.status === null) {
    // No status yet: an interactive session is just starting up.
    if (entry.kind === 'interactive') return ok('working');
    switch (entry.state) {
      case 'working':
        return ok('working');
      case 'blocked':
        return ok('waits_in_terminal');
      case 'done':
        return ok('ready');
      case 'failed':
        return ok('failed');
      case 'stopped':
        return ok('stopped');
      default:
        return ok('unknown', true);
    }
  }
  // A status value we do not know: `state` is not trusted without a known status (see the rule above).
  return ok('unknown', true);
}
