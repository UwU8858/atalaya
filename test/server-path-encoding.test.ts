// The security rules must decide with the route Fastify matched, never with the raw URL: an encoded path
// ("/%61pi/state" is "/api/state" for the router) must never slip past the session, CSRF and Origin rules.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { RunningServer } from '../src/server/listen.ts';
import { demoServer, pageHeaders, raw } from './helpers/http.ts';

let server: RunningServer;

before(async () => {
  server = await demoServer();
});

after(async () => {
  await server.close();
});

const ID = 'de00000000000001';

/** Paths that reach a protected route for the router, or try to, with a different spelling. */
const SPELLINGS = [
  '/%61pi/state',
  '/%61%70%69/state',
  '/api/%73tate',
  '/%2561pi/state',
  '/api/state%00',
  '/api/%2e%2e/api/state',
  '/%2e%2e/api/state',
  '/api/%2E%2E/state',
  '/api/%2fstate',
  '/api%2fstate',
  '/API/state',
  '/Api/state',
  '//api/state',
  '/api//state',
  '/api/./state',
  '/api/../api/state',
  '/api/state;x=1',
  '/api;x/state',
  '/api/state/',
];

describe('encoded and odd spellings of a protected route', () => {
  for (const spelling of SPELLINGS) {
    it(`GET ${spelling} without a session never answers 200`, async () => {
      const reply = await raw({ port: server.port, path: spelling, headers: pageHeaders(server) });
      assert.ok([400, 401, 404].includes(reply.status), `${String(reply.status)} ${reply.text.slice(0, 60)}`);
      assert.doesNotMatch(reply.text, /demo-0001|terminals/);
    });
  }

  it('a percent sign anywhere in the path is a 400, counted as a rejection', async () => {
    const before = server.ctx.rejections.get('path');
    const reply = await raw({ port: server.port, path: '/%61pi/state', headers: pageHeaders(server) });
    assert.equal(reply.status, 400);
    assert.equal(server.ctx.rejections.get('path'), before + 1);
  });

  for (const spelling of ['/%61pi/waits/' + ID + '/answer', '/api/waits/' + ID + '/%61nswer', '//api/waits/' + ID + '/answer', '/api/waits/' + ID + '/answer;x']) {
    it(`POST ${spelling} with the right Origin but no cookie and no CSRF is turned away`, async () => {
      const reply = await raw({ port: server.port, method: 'POST', path: spelling, headers: pageHeaders(server), body: JSON.stringify({ decision: 'allow' }) });
      assert.ok([400, 401, 404].includes(reply.status), String(reply.status));
      assert.doesNotMatch(reply.text, /"ok":true/);
    });
  }

  it('POST /%61pi/terminals with no cookie is turned away', async () => {
    const reply = await raw({
      port: server.port,
      method: 'POST',
      path: '/%61pi/terminals',
      headers: pageHeaders(server),
      body: JSON.stringify({ folderId: '0123456789abcdef', name: 'x', task: 'y' }),
    });
    assert.ok([400, 401, 404].includes(reply.status), String(reply.status));
  });

  it('the page shell and health still work with their plain spelling', async () => {
    assert.equal((await raw({ port: server.port, path: '/api/health', headers: pageHeaders(server) })).status, 200);
    assert.equal((await raw({ port: server.port, path: '/', headers: { Host: `localhost:${String(server.port)}` } })).status, 200);
    assert.equal((await raw({ port: server.port, path: '/app.js', headers: { Host: `localhost:${String(server.port)}` } })).status, 200);
  });
});

describe('no session unless a route is explicitly public', () => {
  it('a POST to a route that does not exist asks for a session too', async () => {
    const reply = await raw({ port: server.port, method: 'POST', path: '/anything', headers: pageHeaders(server), body: '{}' });
    assert.equal(reply.status, 401);
  });

  it('an unknown path under /api needs a session (it is not a public file)', async () => {
    assert.equal((await raw({ port: server.port, path: '/api/nope', headers: pageHeaders(server) })).status, 401);
  });
});
