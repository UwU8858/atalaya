// Everything a route needs, built once at start.
import type { AllowedFolders } from '../actions/folders.ts';
import type { TerminalOpener } from '../actions/open.ts';
import type { HookNotices } from '../hooks/notices.ts';
import type { WaitService } from '../hooks/service.ts';
import type { CompareService } from '../compare/service.ts';
import type { Capabilities } from '../shared/api.ts';
import type { AuthStore } from './auth.ts';
import type { ServerConfig } from './config.ts';
import type { RejectionKind } from './security.ts';
import type { StateHistory } from './history.ts';
import type { EventHub } from './sse.ts';
import type { StateSource } from './source.ts';

/** Counts rejected requests by kind. Only counts: never the content of a request. */
export class Rejections {
  readonly #counts = new Map<RejectionKind, number>();

  count(kind: RejectionKind): void {
    this.#counts.set(kind, (this.#counts.get(kind) ?? 0) + 1);
  }

  get(kind: RejectionKind): number {
    return this.#counts.get(kind) ?? 0;
  }

  get total(): number {
    let sum = 0;
    for (const value of this.#counts.values()) sum += value;
    return sum;
  }
}

export interface Context {
  readonly config: ServerConfig;
  readonly auth: AuthStore;
  readonly hub: EventHub;
  readonly source: StateSource;
  readonly rejections: Rejections;
  /** Open waits (permissions, questions, plans) and how they are answered. */
  readonly waits: WaitService;
  /** The lanes of the day (states over time, in memory). */
  readonly history: StateHistory;
  readonly folders: AllowedFolders;
  readonly opener: TerminalOpener;
  /** The Compare view: the offers of the critical-thinking plugin and the one action that spends money. */
  readonly compare: CompareService;
  /** Where the plugin keeps its files (offers.jsonl and the results). Every path read from them stays inside it. */
  readonly compareDataDir: string;
  /** Notes of the hook guard (a terminal whose Node is too old). Only when the hooks channel is on. */
  readonly notices?: HookNotices;
  readonly version: string;
  readonly now: () => number;
}

export function capabilities(ctx: Pick<Context, 'waits' | 'opener'>): Capabilities {
  return { answer: ctx.waits.writable, open: ctx.opener.canOpen };
}
