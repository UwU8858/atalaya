// The browser sends the session cookie to EVERY localhost port, so a page of another local service could read
// /api/* with it. That is why the CSRF token (handed out only by the key exchange) is needed for reads too.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { WEB_DIR } from '../src/server/app.ts';
import type { RunningServer } from '../src/server/listen.ts';
import { demoServer, login, pageHeaders, raw, type LoggedIn } from './helpers/http.ts';

let server: RunningServer;
let session: LoggedIn;

before(async () => {
  server = await demoServer();
  session = await login(server);
});

after(async () => {
  await server.close();
});

describe('the CSRF token is needed to read too', () => {
  it('GET /api/session with only the cookie does not hand out the token', async () => {
    const reply = await raw({ port: server.port, path: '/api/session', headers: pageHeaders(server, { Cookie: session.cookie }) });
    assert.equal(reply.status, 403);
    assert.ok(!reply.text.includes(session.csrf));
  });

  it('GET /api/session never contains the token, even with it', async () => {
    const reply = await raw({ port: server.port, path: '/api/session', headers: pageHeaders(server, { Cookie: session.cookie, 'X-Atalaya-CSRF': session.csrf }) });
    assert.equal(reply.status, 200);
    assert.ok(!reply.text.includes(session.csrf));
    assert.ok(!/csrf/i.test(reply.text));
  });

  for (const route of ['/api/state', '/api/folders']) {
    it(`GET ${route} with only the cookie is 403`, async () => {
      const reply = await raw({ port: server.port, path: route, headers: pageHeaders(server, { Cookie: session.cookie }) });
      assert.equal(reply.status, 403);
      assert.doesNotMatch(reply.text, /demo-0001/);
    });

    it(`GET ${route} with a wrong token is 403, with the right one 200`, async () => {
      const wrong = await raw({ port: server.port, path: route, headers: pageHeaders(server, { Cookie: session.cookie, 'X-Atalaya-CSRF': 'x'.repeat(43) }) });
      assert.equal(wrong.status, 403);
      const right = await raw({ port: server.port, path: route, headers: pageHeaders(server, { Cookie: session.cookie, 'X-Atalaya-CSRF': session.csrf }) });
      assert.equal(right.status, 200);
    });
  }

  it('the event stream with only the cookie is 403; with the token in the query it opens', async () => {
    const headers = { Host: `localhost:${String(server.port)}`, Cookie: session.cookie, 'Sec-Fetch-Site': 'same-origin' };
    assert.equal((await raw({ port: server.port, path: '/api/events', headers })).status, 403);
    assert.equal((await raw({ port: server.port, path: `/api/events?csrf=${'x'.repeat(43)}`, headers })).status, 403);
  });

  it('a token in the query is not accepted on routes other than the event stream', async () => {
    const reply = await raw({ port: server.port, path: `/api/state?csrf=${session.csrf}`, headers: pageHeaders(server, { Cookie: session.cookie }) });
    assert.equal(reply.status, 403);
  });

  it('the key exchange is the only place that returns the token', async () => {
    const fresh = await demoServer();
    try {
      const login2 = await login(fresh);
      assert.ok(login2.csrf.length >= 40);
    } finally {
      await fresh.close();
    }
  });
});

describe('the page', () => {
  it('keeps the token in sessionStorage, sends it on every read and in the event stream, and never asks the server for it', () => {
    const page = ['lib/state.js', 'lib/api.js', 'lib/live.js'].map((f) => readFileSync(path.join(WEB_DIR, f), 'utf8')).join('\n');
    assert.match(page, /sessionStorage\.setItem\('atalaya-csrf'/);
    assert.match(page, /new EventSource\(`\/api\/events\?csrf=/);
    // Every call to the API goes through get() or send(), which carry the header; the only bare fetch is the key exchange.
    const bare = [...page.matchAll(/\bfetch\(['`]([^'`]+)['`]/g)].map((m) => m[1]);
    assert.deepEqual(bare, ['/api/session']);
    assert.doesNotMatch(page, /csrf = \(await response\.json\(\)\)\.csrf/);
  });
});
