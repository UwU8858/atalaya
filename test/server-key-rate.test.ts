// Guessing the start key is limited, but the limit only counts WRONG keys: whoever spends it must not be able to
// lock the real page out of the one exchange it needs.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createDemoSource } from '../src/server/demo.ts';
import { startServer } from '../src/server/listen.ts';
import { demoServer, pageHeaders, raw } from './helpers/http.ts';

describe('start key attempts', () => {
  it('the correct key still works after the wrong-key allowance is spent', async () => {
    const fresh = await demoServer();
    try {
      const attempt = (key: string) => raw({ port: fresh.port, method: 'POST', path: '/api/session', headers: pageHeaders(fresh), body: JSON.stringify({ key }) });
      const statuses: number[] = [];
      for (let i = 0; i < 25; i++) statuses.push((await attempt(`guess-${String(i)}`)).status);
      assert.equal(statuses[9], 401);
      assert.ok(statuses.slice(10).every((s) => s === 429), 'after the 10th wrong key every wrong key is 429');
      const good = await attempt(fresh.ctx.auth.startKey);
      assert.equal(good.status, 200, 'the right key must not be locked out');
      assert.equal(fresh.ctx.auth.activeSessions, 1);
      assert.ok([401, 429].includes((await attempt(fresh.ctx.auth.startKey)).status), 'the key still works only once');
    } finally {
      await fresh.close();
    }
  });

  it('a spent allowance is given back after a minute', async () => {
    let now = 1_000_000;
    const fresh = await startServer({ port: 0, version: '0.0.0-test', source: createDemoSource({ intervalMs: 60_000 }), now: () => now });
    try {
      const attempt = (key: string) => raw({ port: fresh.port, method: 'POST', path: '/api/session', headers: pageHeaders(fresh), body: JSON.stringify({ key }) });
      for (let i = 0; i < 10; i++) await attempt(`guess-${String(i)}`);
      assert.equal((await attempt('guess-x')).status, 429);
      now += 61_000;
      assert.equal((await attempt('guess-y')).status, 401);
    } finally {
      await fresh.close();
    }
  });
});
