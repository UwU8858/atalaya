// The lanes of the day (state history in memory) and the invented waits of demo mode.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createDemoSource, DEMO_FOLDERS } from '../src/server/demo.ts';
import { StateHistory } from '../src/server/history.ts';
import type { TerminalView } from '../src/shared/api.ts';
import { demoServer, login, pageHeaders, raw } from './helpers/http.ts';

const T0 = 1_700_000_000_000;
const view = (id: string, sinceMs: number): TerminalView => ({ id, name: id, project: 'demo', branch: null, state: 'working', sinceMs, lastLine: null });

describe('state history', () => {
  it('starts with one stretch per terminal and adds one per change of state', () => {
    let now = T0;
    const history = new StateHistory(() => now);
    history.seed([view('a', T0 - 60_000)]);
    now += 1000;
    history.apply({ id: 'a', changes: { state: 'asking', sinceMs: now } });
    history.apply({ id: 'a', changes: { lastLine: 'only a line' } });
    history.apply({ id: 'a', changes: { state: 'asking', sinceMs: now + 5 } });
    assert.deepEqual(history.snapshot().a, [
      { state: 'working', fromMs: T0 - 60_000 },
      { state: 'asking', fromMs: T0 + 1000 },
    ]);
  });

  it('keeps invented past stretches only when they come before the current one', () => {
    const history = new StateHistory(() => T0);
    history.seed([view('a', T0 - 1000)], { a: [{ state: 'ready', fromMs: T0 - 9000 }, { state: 'failed', fromMs: T0 }] });
    assert.deepEqual(history.snapshot().a?.map((s) => s.state), ['ready', 'working']);
  });

  it('forgets a removed terminal and what is older than a day', () => {
    let now = T0;
    const history = new StateHistory(() => now);
    history.seed([view('a', T0), view('b', T0)]);
    now += 3600_000;
    history.apply({ id: 'a', changes: { state: 'ready', sinceMs: now } });
    history.apply({ id: 'b', changes: {}, removed: true });
    now += 30 * 3600_000;
    history.apply({ id: 'a', changes: { state: 'working', sinceMs: now } });
    assert.equal(history.snapshot().b, undefined);
    // The stretch that was running 24 h ago stays, so the lane starts full; the older one goes.
    assert.deepEqual(history.snapshot().a?.map((s) => s.state), ['ready', 'working']);
  });
});

describe('demo waits and lanes', () => {
  it('invents a permission and a question at start, with ids the answer route accepts', () => {
    const waits = createDemoSource().waits?.() ?? [];
    assert.deepEqual(waits.map((w) => w.kind).sort(), ['permission', 'question']);
    for (const w of waits) assert.match(w.id, /^[0-9a-f]{16}$/);
  });

  it('sends the waits and the lanes in the snapshot, and invented folders, while nothing can be written', async () => {
    const server = await demoServer();
    try {
      const { cookie, csrf } = await login(server);
      const state = JSON.parse((await raw({ port: server.port, path: '/api/state', headers: pageHeaders(server, { Cookie: cookie, 'X-Atalaya-CSRF': csrf }) })).text) as {
        waits: { id: string }[];
        history: Record<string, unknown[]>;
        can: unknown;
      };
      assert.equal(state.waits.length, 2);
      assert.equal(Object.keys(state.history).length, 5);
      assert.ok((state.history['demo-0001']?.length ?? 0) > 1);
      assert.deepEqual(state.can, { answer: false, open: false });
      const folders = JSON.parse((await raw({ port: server.port, path: '/api/folders', headers: pageHeaders(server, { Cookie: cookie, 'X-Atalaya-CSRF': csrf }) })).text) as { folders: unknown[]; canOpen: boolean };
      assert.deepEqual(folders, { folders: DEMO_FOLDERS, canOpen: false });
      const id = state.waits[0]?.id ?? '';
      const reply = await raw({
        port: server.port,
        method: 'POST',
        path: `/api/waits/${id}/answer`,
        headers: pageHeaders(server, { Cookie: cookie, 'X-Atalaya-CSRF': csrf }),
        body: JSON.stringify({ decision: 'allow' }),
      });
      assert.equal(reply.status, 403);
    } finally {
      await server.close();
    }
  });

  it('opens and closes waits as the invented terminals move', async () => {
    const source = createDemoSource({ intervalMs: 5 });
    const seen: string[] = [];
    await new Promise<void>((resolve) => {
      source.start(
        () => undefined,
        () => undefined,
        (type) => {
          seen.push(type);
          if (seen.includes('wait') && seen.includes('wait_closed')) resolve();
        },
      );
    });
    source.stop();
    assert.ok(seen.includes('wait_closed'));
  });
});
