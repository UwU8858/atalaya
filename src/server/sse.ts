// Server-sent events stream, GET /api/events.
//  - Every event carries `id: <epoch>.<seq>`, `event: <type>` and `data: <json>`, plus `retry: 2000`.
//  - Heartbeat: a comment line (`: .`) every 15 s keeps proxies and the browser from closing the stream.
//  - On reconnect with Last-Event-ID the missed events are replayed from a buffer of 2,000. If the epoch
//    changed (the server restarted) or the gap does not fit, a fresh snapshot is sent instead.
//  - The stream is read-only: no state change ever travels through it.
import { randomBytes } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import type { EventType } from '../shared/api.ts';
import { SSE } from '../shared/constants.ts';

export interface SseEvent {
  readonly seq: number;
  readonly type: EventType;
  readonly data: unknown;
}

interface Client {
  readonly out: ServerResponse;
  readonly sessionHash: string;
  readonly heartbeat: NodeJS.Timeout;
}

export function formatEvent(epoch: string, seq: number, type: EventType, data: unknown): string {
  return `id: ${epoch}.${String(seq)}\nevent: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** Reads "<epoch>.<seq>" from Last-Event-ID; null when it has another shape. */
export function parseLastEventId(text: unknown): { epoch: string; seq: number } | null {
  if (typeof text !== 'string') return null;
  const match = /^([0-9a-f]{12})\.(\d{1,15})$/.exec(text.trim());
  if (match?.[1] === undefined || match[2] === undefined) return null;
  return { epoch: match[1], seq: Number(match[2]) };
}

export class EventHub {
  /** Changes on every start: a client with another epoch gets a fresh snapshot. */
  readonly epoch = randomBytes(6).toString('hex');
  readonly #capacity: number;
  readonly #buffer: SseEvent[] = [];
  readonly #clients = new Set<Client>();
  readonly #version: string;
  #snapshot: () => unknown = () => ({});
  #seq = 0;

  constructor(version: string, capacity: number = SSE.bufferSize) {
    this.#version = version;
    this.#capacity = capacity;
  }

  /** Who builds the snapshot (set once everything else exists). */
  setSnapshot(build: () => unknown): void {
    this.#snapshot = build;
  }

  get seq(): number {
    return this.#seq;
  }

  get connected(): number {
    return this.#clients.size;
  }

  publish(type: EventType, data: unknown): void {
    this.#seq++;
    const event: SseEvent = { seq: this.#seq, type, data };
    this.#buffer.push(event);
    if (this.#buffer.length > this.#capacity) this.#buffer.splice(0, this.#buffer.length - this.#capacity);
    const text = formatEvent(this.epoch, event.seq, type, data);
    for (const client of this.#clients) client.out.write(text);
  }

  /** Events to resend after `seq`, or null when they no longer fit in the buffer (send a snapshot). */
  missedSince(seq: number): SseEvent[] | null {
    if (seq > this.#seq) return null;
    if (seq === this.#seq) return [];
    const first = this.#buffer[0];
    if (first === undefined || first.seq > seq + 1) return null;
    return this.#buffer.filter((event) => event.seq > seq);
  }

  /** Serves one already-checked connection (valid session, same origin). Writes headers and the first events. */
  connect(out: ServerResponse, sessionHash: string, lastEventId: unknown, headers: Readonly<Record<string, string>>): void {
    out.writeHead(200, {
      ...headers,
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    out.write(`retry: ${String(SSE.retryMs)}\n\n`);
    const previous = parseLastEventId(lastEventId);
    const missed = previous !== null && previous.epoch === this.epoch ? this.missedSince(previous.seq) : null;
    if (missed === null) {
      out.write(formatEvent(this.epoch, this.#seq, 'hello', { version: this.#version, epoch: this.epoch }));
      out.write(formatEvent(this.epoch, this.#seq, 'snapshot', this.#snapshot()));
    } else {
      for (const event of missed) out.write(formatEvent(this.epoch, event.seq, event.type, event.data));
    }
    const heartbeat = setInterval(() => {
      out.write(': .\n\n');
    }, SSE.heartbeatMs);
    heartbeat.unref();
    const client: Client = { out, sessionHash, heartbeat };
    this.#clients.add(client);
    const remove = (): void => {
      clearInterval(heartbeat);
      this.#clients.delete(client);
    };
    out.once('close', remove);
    out.once('error', remove);
  }

  #close(client: Client, type: EventType, data: unknown): void {
    clearInterval(client.heartbeat);
    this.#clients.delete(client);
    client.out.end(formatEvent(this.epoch, this.#seq, type, data));
  }

  /** Ends the streams of one session (when it logs out). Returns how many were closed. */
  closeSession(sessionHash: string): number {
    let closed = 0;
    for (const client of [...this.#clients]) {
      if (client.sessionHash !== sessionHash) continue;
      this.#close(client, 'shutdown', { reason: 'logout' });
      closed++;
    }
    return closed;
  }

  /** On shutdown: `shutdown{reason}` to everyone, then close. */
  closeAll(reason: string): void {
    for (const client of [...this.#clients]) this.#close(client, 'shutdown', { reason });
  }
}
