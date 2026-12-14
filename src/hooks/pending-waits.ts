// Long waits of the permission hook: the client connection stays open until the person decides, the
// terminal answers first, or the deadline passes.
//  - Chunked 200: headers right away, a first heartbeat of spaces at once and then one every
//    `heartbeatMs` (the client gives up after 45 s without bytes).
//  - ONE heartbeat timer for all waits, and only while there is at least one: at rest nothing wakes up.
//  - Every wait has its own server deadline (the client deadline minus a margin): when it passes, the
//    response is closed with an empty body.
//  - Shutdown: every wait is closed with an empty body ("no decision"), so the hook exits cleanly.
//  - Restart: every wait is cut WITHOUT answering (destroy) so the client sees a dropped connection and
//    reconnects with the same key. Never an empty 200, which the client would read as "no decision".
//  - A decision is only delivered to the connection that created the wait: same key and same pid.
import type { ServerResponse } from 'node:http';
import { HOOK_WAITS } from '../shared/constants.ts';

export type WaitKind = 'permission' | 'question';

export interface WaitData {
  readonly kind: WaitKind;
  readonly key: string;
  readonly sessionId: string;
  readonly pid: number | null;
  /** Server deadline as an absolute time in ms (same clock as the injected `now`). */
  readonly untilMs: number;
  readonly requestId?: string;
  readonly event?: string;
}

export interface LiveWait extends WaitData {
  readonly openedMs: number;
}

interface InternalWait extends LiveWait {
  readonly res: ServerResponse;
  deadline: NodeJS.Timeout;
  closed: boolean;
}

export interface WaitCallbacks {
  /** The server deadline passed (the response was already closed with an empty body). */
  readonly onExpire: (wait: LiveWait) => void;
  /** The client went away (or we cut it) without us closing the wait. */
  readonly onDrop: (wait: LiveWait) => void;
}

const HEARTBEAT = ' '.repeat(HOOK_WAITS.heartbeatBytes);

export class PendingWaits {
  readonly #now: () => number;
  readonly #byKey = new Map<string, InternalWait>();
  #heartbeat: NodeJS.Timeout | null = null;
  readonly #heartbeatMs: number;

  constructor(now: () => number, heartbeatMs: number = HOOK_WAITS.heartbeatMs) {
    this.#now = now;
    this.#heartbeatMs = heartbeatMs;
  }

  get count(): { permission: number; question: number } {
    let permission = 0;
    let question = 0;
    for (const wait of this.#byKey.values()) {
      if (wait.kind === 'permission') permission++;
      else question++;
    }
    return { permission, question };
  }

  get(key: string): LiveWait | undefined {
    return this.#byKey.get(key);
  }

  getByRequestId(id: string): LiveWait | undefined {
    for (const wait of this.#byKey.values()) if (wait.requestId === id) return wait;
    return undefined;
  }

  /** Every open wait (a copy: it is safe to release waits while iterating). */
  all(): LiveWait[] {
    return [...this.#byKey.values()];
  }

  bySession(sessionId: string, kind?: WaitKind): LiveWait[] {
    return [...this.#byKey.values()].filter((w) => w.sessionId === sessionId && (kind === undefined || w.kind === kind));
  }

  /**
   * Open a wait: write the headers and the first heartbeat. If one with the same key was already open (a
   * reconnection while the old one was still open), the old one is cut without answering.
   */
  open(
    data: WaitData,
    res: ServerResponse,
    headers: Readonly<Record<string, string>>,
    callbacks: WaitCallbacks,
  ): LiveWait {
    const previous = this.#byKey.get(data.key);
    if (previous !== undefined) this.#cut(previous);
    const now = this.#now();
    res.writeHead(200, { 'Cache-Control': 'no-store', ...headers });
    res.write(HEARTBEAT);
    const wait: InternalWait = {
      ...data,
      openedMs: now,
      res,
      closed: false,
      deadline: setTimeout(
        () => {
          if (wait.closed) return;
          this.#finish(wait, '');
          callbacks.onExpire(wait);
        },
        Math.max(0, data.untilMs - now),
      ),
    };
    this.#byKey.set(data.key, wait);
    res.once('close', () => {
      clearTimeout(wait.deadline);
      if (this.#byKey.get(wait.key) === wait) this.#byKey.delete(wait.key);
      this.#checkHeartbeat();
      if (!wait.closed) {
        wait.closed = true;
        callbacks.onDrop(wait);
      }
    });
    this.#checkHeartbeat();
    return wait;
  }

  /** Deliver the final body through the wait with that key (and that pid, when given). */
  deliver(key: string, body: string, pid?: number | null): boolean {
    const wait = this.#byKey.get(key);
    if (wait === undefined || wait.closed) return false;
    if (pid !== undefined && pid !== null && wait.pid !== null && wait.pid !== pid) return false;
    this.#finish(wait, body);
    return true;
  }

  /** Release a wait with no decision (empty body): the client exits cleanly. */
  release(key: string): boolean {
    const wait = this.#byKey.get(key);
    if (wait === undefined || wait.closed) return false;
    this.#finish(wait, '');
    return true;
  }

  releaseSession(sessionId: string, kind?: WaitKind): number {
    let released = 0;
    for (const wait of this.bySession(sessionId, kind)) if (this.release(wait.key)) released++;
    return released;
  }

  /** Shutdown: release every wait with no decision. */
  releaseAll(): number {
    let released = 0;
    for (const wait of [...this.#byKey.values()]) {
      if (!wait.closed) {
        this.#finish(wait, '');
        released++;
      }
    }
    return released;
  }

  /** Restart: cut every wait without answering, so the clients reconnect. */
  cutAll(): number {
    const all = [...this.#byKey.values()];
    for (const wait of all) this.#cut(wait);
    return all.length;
  }

  #finish(wait: InternalWait, body: string): void {
    wait.closed = true;
    clearTimeout(wait.deadline);
    if (this.#byKey.get(wait.key) === wait) this.#byKey.delete(wait.key);
    this.#checkHeartbeat();
    try {
      wait.res.end(body);
    } catch {
      // the client is already gone
    }
  }

  #cut(wait: InternalWait): void {
    wait.closed = true;
    clearTimeout(wait.deadline);
    if (this.#byKey.get(wait.key) === wait) this.#byKey.delete(wait.key);
    this.#checkHeartbeat();
    wait.res.destroy();
  }

  #checkHeartbeat(): void {
    if (this.#byKey.size > 0 && this.#heartbeat === null) {
      this.#heartbeat = setInterval(() => {
        for (const wait of this.#byKey.values()) {
          if (!wait.closed) wait.res.write(HEARTBEAT);
        }
      }, this.#heartbeatMs);
      this.#heartbeat.unref();
    } else if (this.#byKey.size === 0 && this.#heartbeat !== null) {
      clearInterval(this.#heartbeat);
      this.#heartbeat = null;
    }
  }
}
