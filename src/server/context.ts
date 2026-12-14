// Everything a route needs, built once at start.
import type { AuthStore } from './auth.ts';
import type { ServerConfig } from './config.ts';
import type { RejectionKind } from './security.ts';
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
  readonly version: string;
  readonly now: () => number;
}
