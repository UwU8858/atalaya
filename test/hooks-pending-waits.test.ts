import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { ServerResponse } from 'node:http';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { PendingWaits, type LiveWait, type WaitData } from '../src/hooks/pending-waits.ts';
import { HOOK_WAITS } from '../src/shared/constants.ts';

/** Minimal stand-in for a ServerResponse: records what was written and how it ended. */
class FakeResponse extends EventEmitter {
  status: number | null = null;
  headers: Record<string, string> = {};
  chunks: string[] = [];
  ended = false;
  destroyed = false;

  writeHead(status: number, headers: Record<string, string>): this {
    this.status = status;
    this.headers = headers;
    return this;
  }

  write(chunk: string): boolean {
    this.chunks.push(chunk);
    return true;
  }

  end(chunk?: string): this {
    if (chunk !== undefined) this.chunks.push(chunk);
    this.ended = true;
    this.emit('close');
    return this;
  }

  destroy(): this {
    this.destroyed = true;
    this.emit('close');
    return this;
  }

  asResponse(): ServerResponse {
    return this as unknown as ServerResponse;
  }
}

let clock = 0;
const now = (): number => clock;

function data(key: string, extra: Partial<WaitData> = {}): WaitData {
  return { kind: 'permission', key, sessionId: 'demo-session', pid: 100, untilMs: clock + 60_000, ...extra };
}

function callbacks(): { expired: LiveWait[]; dropped: LiveWait[]; onExpire: (w: LiveWait) => void; onDrop: (w: LiveWait) => void } {
  const expired: LiveWait[] = [];
  const dropped: LiveWait[] = [];
  return { expired, dropped, onExpire: (w) => expired.push(w), onDrop: (w) => dropped.push(w) };
}

describe('PendingWaits', () => {
  beforeEach(() => {
    clock = 1_000;
    mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  });
  afterEach(() => {
    mock.timers.reset();
  });

  test('open writes headers and a first heartbeat of the configured size', () => {
    const waits = new PendingWaits(now);
    const res = new FakeResponse();
    waits.open(data('k1'), res.asResponse(), { 'Content-Type': 'application/json' }, callbacks());
    assert.equal(res.status, 200);
    assert.equal(res.headers['Cache-Control'], 'no-store');
    assert.equal(res.headers['Content-Type'], 'application/json');
    assert.equal(res.chunks[0], ' '.repeat(HOOK_WAITS.heartbeatBytes));
    assert.deepEqual(waits.count, { permission: 1, question: 0 });
    waits.releaseAll();
  });

  test('the shared heartbeat writes to every open wait and stops when none is left', () => {
    const waits = new PendingWaits(now, 100);
    const a = new FakeResponse();
    const b = new FakeResponse();
    waits.open(data('a'), a.asResponse(), {}, callbacks());
    waits.open(data('b', { kind: 'question' }), b.asResponse(), {}, callbacks());
    assert.deepEqual(waits.count, { permission: 1, question: 1 });
    mock.timers.tick(100);
    assert.equal(a.chunks.length, 2);
    assert.equal(b.chunks.length, 2);
    waits.release('a');
    mock.timers.tick(100);
    assert.equal(a.chunks.length, 3); // only the final (empty) body from end()
    assert.equal(b.chunks.length, 3);
    waits.release('b');
    mock.timers.tick(1_000);
    assert.equal(b.chunks.length, 4);
  });

  test('deliver sends the body and closes; a second deliver does nothing', () => {
    const waits = new PendingWaits(now);
    const res = new FakeResponse();
    const cb = callbacks();
    waits.open(data('k'), res.asResponse(), {}, cb);
    assert.equal(waits.deliver('k', '{"ok":true}'), true);
    assert.equal(res.chunks.at(-1), '{"ok":true}');
    assert.equal(res.ended, true);
    assert.equal(waits.deliver('k', 'again'), false);
    assert.equal(waits.get('k'), undefined);
    assert.deepEqual(cb.dropped, []);
  });

  test('deliver refuses a different pid but accepts the same one or none', () => {
    const waits = new PendingWaits(now);
    const res = new FakeResponse();
    waits.open(data('k', { pid: 100 }), res.asResponse(), {}, callbacks());
    assert.equal(waits.deliver('k', 'x', 999), false);
    assert.equal(res.ended, false);
    assert.equal(waits.deliver('k', 'x', 100), true);

    const res2 = new FakeResponse();
    waits.open(data('k2', { pid: null }), res2.asResponse(), {}, callbacks());
    assert.equal(waits.deliver('k2', 'y', 12345), true);
  });

  test('the server deadline closes with an empty body and calls onExpire', () => {
    const waits = new PendingWaits(now);
    const res = new FakeResponse();
    const cb = callbacks();
    waits.open(data('k', { untilMs: clock + 5_000 }), res.asResponse(), {}, cb);
    mock.timers.tick(4_999);
    assert.equal(res.ended, false);
    mock.timers.tick(1);
    assert.equal(res.ended, true);
    assert.equal(res.chunks.at(-1), '');
    assert.equal(cb.expired.length, 1);
    assert.equal(cb.dropped.length, 0);
    assert.equal(waits.get('k'), undefined);
  });

  test('a client that disconnects triggers onDrop and is forgotten', () => {
    const waits = new PendingWaits(now);
    const res = new FakeResponse();
    const cb = callbacks();
    waits.open(data('k'), res.asResponse(), {}, cb);
    res.emit('close');
    assert.equal(cb.dropped.length, 1);
    assert.equal(waits.get('k'), undefined);
    assert.equal(waits.release('k'), false);
  });

  test('reopening the same key cuts the previous connection without answering', () => {
    const waits = new PendingWaits(now);
    const first = new FakeResponse();
    const second = new FakeResponse();
    const cb = callbacks();
    waits.open(data('k'), first.asResponse(), {}, cb);
    waits.open(data('k'), second.asResponse(), {}, cb);
    assert.equal(first.destroyed, true);
    assert.equal(first.ended, false);
    assert.equal(cb.dropped.length, 0);
    assert.equal(waits.get('k')?.openedMs, clock);
    assert.equal(waits.all().length, 1);
    waits.releaseAll();
  });

  test('cutAll destroys every connection without a body; releaseAll ends them with an empty body', () => {
    const waits = new PendingWaits(now);
    const a = new FakeResponse();
    const b = new FakeResponse();
    waits.open(data('a'), a.asResponse(), {}, callbacks());
    waits.open(data('b'), b.asResponse(), {}, callbacks());
    assert.equal(waits.cutAll(), 2);
    assert.equal(a.destroyed && b.destroyed, true);
    assert.equal(a.ended || b.ended, false);
    assert.equal(waits.all().length, 0);

    const c = new FakeResponse();
    const d = new FakeResponse();
    waits.open(data('c'), c.asResponse(), {}, callbacks());
    waits.open(data('d'), d.asResponse(), {}, callbacks());
    assert.equal(waits.releaseAll(), 2);
    assert.equal(c.ended && d.ended, true);
    assert.equal(c.chunks.at(-1), '');
  });

  test('lookups by session, kind and request id', () => {
    const waits = new PendingWaits(now);
    const make = (key: string, extra: Partial<WaitData>): FakeResponse => {
      const res = new FakeResponse();
      waits.open(data(key, extra), res.asResponse(), {}, callbacks());
      return res;
    };
    make('a', { sessionId: 's1', requestId: 'req-1' });
    make('b', { sessionId: 's1', kind: 'question' });
    make('c', { sessionId: 's2' });
    assert.equal(waits.getByRequestId('req-1')?.key, 'a');
    assert.equal(waits.getByRequestId('nope'), undefined);
    assert.equal(waits.bySession('s1').length, 2);
    assert.deepEqual(waits.bySession('s1', 'question').map((w) => w.key), ['b']);
    assert.equal(waits.releaseSession('s1', 'permission'), 1);
    assert.equal(waits.releaseSession('s1'), 1);
    assert.equal(waits.all().length, 1);
    waits.releaseAll();
  });

  test('a response that throws on end does not break release', () => {
    const waits = new PendingWaits(now);
    const res = new FakeResponse();
    res.end = (): never => {
      throw new Error('socket closed');
    };
    waits.open(data('k'), res.asResponse(), {}, callbacks());
    assert.equal(waits.release('k'), true);
    assert.equal(waits.get('k'), undefined);
  });
});
