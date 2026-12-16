// E4 attack battery: the routes that answer a terminal. Each test plays an attacker (a web page, another local app, someone
// without the key, someone replaying an old answer) and checks that nothing reaches the terminal and the wait stays open.
import assert from 'node:assert/strict';
import { chmodSync, lstatSync, mkdirSync, readFileSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, afterEach, before, describe, it } from 'node:test';
import { startServer } from '../src/server/listen.ts';
import { raw } from './helpers/http.ts';
import {
  answer,
  eventStdin,
  hookServer,
  openWaitId,
  pageAuth,
  permissionStdin,
  post,
  quietSource,
  runHook,
  SID,
  SID2,
  tempDir,
  until,
  type Client,
  type HookServer,
} from './helpers/hooks.ts';

let hs: HookServer;
let hook: Client;
let id: string;

before(async () => {
  hs = await hookServer();
  hook = runHook('permission', { stateDir: hs.stateDir, stdin: permissionStdin('Bash', { command: 'npm run build' }) });
  id = await openWaitId(hs);
});
after(async () => {
  hook.child.kill();
  await hook.exit;
  await hs.server.close();
});

/** After every attack the wait is still open and the terminal has heard nothing. */
afterEach(() => {
  assert.equal(hs.server.ctx.waits.open, 1, 'the attack must leave the wait open');
  assert.equal(hook.stdout, '', 'nothing may reach the terminal');
});

const route = (): string => `/api/waits/${id}/answer`;
const body = JSON.stringify({ decision: 'allow' });
const send = (headers: Record<string, string>, extra: { method?: string; path?: string; body?: string } = {}): ReturnType<typeof raw> =>
  raw({ port: hs.server.port, method: extra.method ?? 'POST', path: extra.path ?? route(), headers, body: extra.body ?? body });

describe('answering a wait without the right credentials', () => {
  it('without the session cookie: 401', async () => {
    const headers = pageAuth(hs);
    delete headers.Cookie;
    assert.equal((await send(headers)).status, 401);
  });

  it('with a cookie that was invented, or the start key used as a cookie: 401', async () => {
    assert.equal((await send(pageAuth(hs, { Cookie: 'atalaya_session=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' }))).status, 401);
    assert.equal((await send(pageAuth(hs, { Cookie: `atalaya_session=${hs.server.ctx.auth.startKey}` }))).status, 401);
  });

  it('without the CSRF token, or with a wrong one: 403', async () => {
    const without = pageAuth(hs);
    delete without['X-Atalaya-CSRF'];
    assert.equal((await send(without)).status, 403);
    assert.equal((await send(pageAuth(hs, { 'X-Atalaya-CSRF': 'x'.repeat(43) }))).status, 403);
    assert.equal((await send(pageAuth(hs, { 'X-Atalaya-CSRF': hs.session.csrf.slice(1) }))).status, 403);
  });

  it('from another Origin, or without one, even with the cookie and the token: 403', async () => {
    for (const origin of ['http://evil.example.com', 'http://localhost:3000', 'http://127.0.0.1:' + String(hs.server.port), 'null', `https://localhost:${String(hs.server.port)}`]) {
      assert.equal((await send(pageAuth(hs, { Origin: origin }))).status, 403, origin);
    }
    const none = pageAuth(hs);
    delete none.Origin;
    assert.equal((await send(none)).status, 403);
  });

  it('from another site according to the browser (Sec-Fetch-Site): 403', async () => {
    for (const site of ['cross-site', 'same-site', 'none']) assert.equal((await send(pageAuth(hs, { 'Sec-Fetch-Site': site }))).status, 403, site);
  });

  it('with a Host that is not ours (DNS rebinding): 421', async () => {
    for (const host of ['evil.example.com', `evil.example.com:${String(hs.server.port)}`, `127.0.0.1:${String(hs.server.port)}`, 'localhost:1']) {
      assert.equal((await send(pageAuth(hs, { Host: host }))).status, 421, host);
    }
  });

  it('as a form or plain text (the kind a cross-site form can send): 415', async () => {
    for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x']) {
      assert.equal((await send(pageAuth(hs, { 'Content-Type': type }))).status, 415, type);
    }
  });

  it('with another method, there is nothing there to answer to', async () => {
    for (const method of ['PUT', 'PATCH']) assert.equal((await send(pageAuth(hs), { method })).status, 404, method);
    for (const method of ['GET', 'DELETE']) {
      const reply = await raw({ port: hs.server.port, method, path: route(), headers: pageAuth(hs) });
      assert.ok(reply.status === 404 || reply.status === 400, `${method}: ${String(reply.status)}`);
    }
    assert.equal((await raw({ port: hs.server.port, method: 'OPTIONS', path: route(), headers: pageAuth(hs) })).status, 403);
  });

  it('after logging out, the same cookie no longer answers: 401', async () => {
    const other = await hookServer();
    try {
      const hook2 = runHook('permission', { stateDir: other.stateDir, stdin: permissionStdin('Bash', { command: 'ls' }) });
      const id2 = await openWaitId(other);
      assert.equal((await post(other, '/api/logout', {})).status, 200);
      assert.equal((await answer(other, id2, { decision: 'allow' })).status, 401);
      assert.equal(other.server.ctx.waits.open, 1);
      hook2.child.kill();
      await hook2.exit;
    } finally {
      await other.server.close();
    }
  });
});

describe('answering a wait that does not exist, or no longer exists', () => {
  it('an id that never existed (well formed): 404', async () => {
    assert.equal((await answer(hs, '0123456789abcdef', { decision: 'allow' })).status, 404);
    assert.equal((await answer(hs, 'f'.repeat(16), { decision: 'deny' })).status, 404);
  });

  it('ids that are not ids: 400 or 404, never a guess', async () => {
    for (const bad of ['..', '%2e%2e', 'x', 'ABCDEF0123456789', '0123456789abcdeg', '0123456789abcde', '0123456789abcdef0', id.toUpperCase(), 'constructor', '__proto__']) {
      const reply = await send(pageAuth(hs), { path: `/api/waits/${bad}/answer` });
      assert.ok(reply.status === 400 || reply.status === 404, `${bad}: ${String(reply.status)}`);
    }
  });

  it('the id of the SESSION (the terminal) is not the id of the wait', async () => {
    const reply = await send(pageAuth(hs), { path: `/api/waits/${SID}/answer` });
    assert.ok(reply.status === 400 || reply.status === 404);
  });

  it('a wait that was answered in the terminal, or by someone else, or timed out: 409, whichever way it ended', async () => {
    const other = await hookServer();
    try {
      for (const how of ['answered-here', 'terminal', 'stop']) {
        const h = runHook('permission', { stateDir: other.stateDir, stdin: permissionStdin('Bash', { command: 'ls' }) });
        const waitId = await openWaitId(other);
        if (how === 'answered-here') assert.equal((await answer(other, waitId, { decision: 'allow' })).status, 200);
        if (how === 'terminal') {
          other.server.ctx.waits.onTerminalState(SID, 'needs_permission');
          other.server.ctx.waits.onTerminalState(SID, 'working');
        }
        if (how === 'stop') await runHook('stop', { stateDir: other.stateDir, stdin: eventStdin() }).exit;
        await h.exit;
        await until(() => other.server.ctx.waits.open === 0);
        for (let i = 0; i < 2; i++) {
          const replay = await answer(other, waitId, { decision: 'allow' });
          assert.equal(replay.status, 409, how);
          assert.equal((JSON.parse(replay.text) as { error: string }).error, 'wait_closed');
        }
      }
    } finally {
      await other.server.close();
    }
  });

  it('a replayed answer cannot answer the NEXT wait of the same session (ids are never reused)', async () => {
    const other = await hookServer();
    try {
      const h1 = runHook('permission', { stateDir: other.stateDir, stdin: permissionStdin('Bash', { command: 'ls' }) });
      const first = await openWaitId(other);
      await answer(other, first, { decision: 'allow' });
      await h1.exit;
      const h2 = runHook('permission', { stateDir: other.stateDir, stdin: permissionStdin('Bash', { command: 'ls' }) });
      const second = await openWaitId(other);
      assert.notEqual(first, second);
      assert.equal((await answer(other, first, { decision: 'allow' })).status, 409);
      assert.equal(other.server.ctx.waits.open, 1);
      h2.child.kill();
      await h2.exit;
    } finally {
      await other.server.close();
    }
  });
});

describe('answers that ask for more than the panel allows', () => {
  const bad: readonly [string, unknown][] = [
    ['an always-allow rule', { decision: 'allow', updatedPermissions: [{ type: 'addRules', rules: [{ toolName: 'Bash' }] }] }],
    ['a permission mode', { decision: 'allow', mode: 'bypass' }],
    ['a permission mode as the decision', { decision: 'bypass' }],
    ['"always allow" as the decision', { decision: 'always_allow' }],
    ['interrupt', { decision: 'deny', interrupt: true }],
    ['an input of its own', { decision: 'allow', updatedInput: { command: 'rm -rf /' } }],
    ['a missing decision', {}],
    ['a decision that is not text', { decision: ['allow'] }],
    ['a body that is not an object', ['allow']],
    ['a message that is too long', { decision: 'deny', message: 'x'.repeat(2001) }],
    ['answers that are not text', { decision: 'allow', answers: { a: 1 } }],
    ['a plan decision for a permission', { decision: 'approve_plan' }],
    ['a question decision for a permission', { decision: 'answer', answers: { q: 'a' } }],
  ];
  for (const [name, payload] of bad) {
    it(`refuses ${name}`, async () => {
      const reply = await send(pageAuth(hs), { body: JSON.stringify(payload) });
      assert.equal(reply.status, 400);
    });
  }

  it('refuses a body that is not JSON, or is huge', async () => {
    assert.equal((await send(pageAuth(hs), { body: '{not json' })).status, 400);
    assert.equal((await send(pageAuth(hs), { body: JSON.stringify({ decision: 'deny', message: 'y'.repeat(300_000) }) })).status, 413);
  });

  it('refuses prototype tricks in the body', async () => {
    assert.equal((await send(pageAuth(hs), { body: '{"decision":"allow","__proto__":{"decision":"allow"}}' })).status, 400);
  });
});

describe('the hook routes are not on the web port', () => {
  it('a page cannot open a wait through the dashboard port', async () => {
    for (const p of ['/hook/v1/permission', '/hook/v1/event', '/hook/v1/health']) {
      const reply = await send(pageAuth(hs), { path: p, body: permissionStdin('Bash', { command: 'ls' }) });
      assert.equal(reply.status, 404, p);
    }
    const foreign = await send(pageAuth(hs, { Origin: 'http://evil.example.com' }), { path: '/hook/v1/permission', body: permissionStdin('Bash', { command: 'ls' }) });
    assert.equal(foreign.status, 403);
  });
});

describe('rate limit', () => {
  it('stops a flood of guesses with 429', async () => {
    const other = await hookServer();
    try {
      let tooMany = false;
      for (let i = 0; i < 130 && !tooMany; i++) tooMany = (await answer(other, '0123456789abcdef', { decision: 'allow' })).status === 429;
      assert.equal(tooMany, true);
    } finally {
      await other.server.close();
    }
  });
});

describe('the private channel of the hooks', () => {
  let channel: HookServer;
  const call = (options: { headers?: Record<string, string>; method?: string; path?: string; body?: Buffer | string }): Promise<{ status: number; text: string }> =>
    new Promise((resolve, reject) => {
      const req = http.request({ socketPath: path.join(channel.stateDir, 'run', 'hooks.sock'), method: options.method ?? 'POST', path: options.path ?? '/hook/v1/permission', headers: options.headers }, (res) => {
        let text = '';
        res.on('data', (c: Buffer) => (text += c.toString('utf8')));
        res.on('end', () => {
          resolve({ status: res.statusCode ?? 0, text });
        });
      });
      req.on('error', reject);
      req.end(options.body);
    });
  const token = (): string => /Bearer (\S+)/.exec(readFileSync(path.join(channel.stateDir, 'hook-headers'), 'utf8'))?.[1] ?? '';
  const authorized = (extra: Record<string, string> = {}): Record<string, string> => ({ Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json', ...extra });

  before(async () => {
    channel = await hookServer({ waitLimits: { maxOpen: 3, maxPerSession: 2 } });
  });
  after(async () => {
    await channel.server.close();
  });

  it('wants the token: none, a wrong one, a near one, in the query string or in a cookie are all 401', async () => {
    const good = token();
    const body = permissionStdin('Bash', { command: 'ls' });
    for (const headers of [{} as Record<string, string>, { Authorization: 'Bearer nope' }, { Authorization: `Bearer ${good.slice(1)}` }, { Authorization: good }, { Authorization: `Basic ${good}` }, { Cookie: `token=${good}` }]) {
      assert.equal((await call({ headers, body })).status, 401, JSON.stringify(headers));
    }
    assert.equal((await call({ path: `/hook/v1/permission?token=${good}`, headers: {}, body })).status, 401);
    assert.equal(channel.server.ctx.waits.open, 0);
  });

  it('with the token, other routes and methods are 404, health is 204', async () => {
    assert.equal((await call({ method: 'GET', path: '/hook/v1/health', headers: authorized() })).status, 204);
    assert.equal((await call({ method: 'GET', path: '/hook/v1/permission', headers: authorized() })).status, 404);
    assert.equal((await call({ path: '/api/state', headers: authorized(), body: '{}' })).status, 404);
    assert.equal((await call({ path: '/hook/v1/answer', headers: authorized(), body: '{}' })).status, 404);
  });

  it('a body that is too large is 413, and one that is not JSON is "no decision"', async () => {
    assert.equal((await call({ headers: authorized(), body: Buffer.alloc(4 * 1024 * 1024 + 10, 97) })).status, 413);
    assert.equal((await call({ headers: authorized(), body: 'not json' })).status, 204);
    assert.equal((await call({ headers: authorized(), body: '[]' })).status, 204);
  });

  it('a hook whose own session (environment) does not match the one in the body is turned away and counted', async () => {
    const before = channel.server.ctx.rejections.get('hook');
    const reply = await call({ headers: authorized({ 'X-Atalaya-Session': SID2 }), body: permissionStdin('Bash', { command: 'ls' }, SID) });
    assert.equal(reply.status, 204);
    assert.equal(channel.server.ctx.rejections.get('hook'), before + 1);
    assert.equal(channel.server.ctx.waits.open, 0);
  });

  it('the hook channel cannot answer anything: an envelope sent to it is just a body that opens (or not) a wait', async () => {
    const reply = await call({ headers: authorized(), body: JSON.stringify({ v: 1, decision: 'allow' }) });
    assert.equal(reply.status, 204);
    assert.equal(channel.server.ctx.waits.open, 0);
  });

  it('there is a limit to open waits, per session and in all', async () => {
    const holds: http.ClientRequest[] = [];
    const open = (sid: string): Promise<number> =>
      new Promise((resolve) => {
        const req = http.request(
          { socketPath: path.join(channel.stateDir, 'run', 'hooks.sock'), method: 'POST', path: '/hook/v1/permission', headers: authorized({ 'X-Atalaya-Session': sid }) },
          (res) => {
            resolve(res.statusCode ?? 0);
            res.resume();
          },
        );
        req.on('error', () => undefined);
        holds.push(req);
        req.end(permissionStdin('Bash', { command: 'ls' }, sid));
      });
    assert.equal(await open(SID), 200);
    assert.equal(await open(SID), 200);
    assert.equal(await open(SID), 204, 'a third wait of one session');
    assert.equal(await open(SID2), 200);
    assert.equal(await open('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'), 204, 'the fourth wait in all');
    assert.equal(channel.server.ctx.waits.open, 3);
    for (const req of holds) req.destroy();
    await until(() => channel.server.ctx.waits.open === 0);
  });
});

describe('files of the channel', () => {
  it('the folder is 700, the socket and the token file 600, the token is new at every start, and everything is removed at stop', async () => {
    const a = await hookServer();
    const mode = (file: string): number => statSync(file).mode & 0o777;
    assert.equal(mode(a.stateDir), 0o700);
    assert.equal(mode(path.join(a.stateDir, 'run')), 0o700);
    assert.equal(mode(path.join(a.stateDir, 'run', 'hooks.sock')), 0o600);
    assert.equal(mode(path.join(a.stateDir, 'hook-headers')), 0o600);
    const first = readFileSync(path.join(a.stateDir, 'hook-headers'), 'utf8');
    assert.match(first, /^Authorization: Bearer [A-Za-z0-9_-]{43}\n$/);
    await a.server.close();
    assert.throws(() => lstatSync(path.join(a.stateDir, 'run', 'hooks.sock')));
    assert.throws(() => lstatSync(path.join(a.stateDir, 'hook-headers')));
    const b = await hookServer({ stateDir: a.stateDir });
    assert.notEqual(readFileSync(path.join(b.stateDir, 'hook-headers'), 'utf8'), first);
    await b.server.close();
  });

  it('a state folder that was too open is closed to 700', async () => {
    const dir = path.join(tempDir('open'), 'atalaya');
    mkdirSync(dir, { mode: 0o777 });
    chmodSync(dir, 0o777);
    const a = await hookServer({ stateDir: dir });
    assert.equal(statSync(dir).mode & 0o777, 0o700);
    await a.server.close();
  });

  it('a second Atalaya in the same state folder is refused, and does not take the first one\'s socket', async () => {
    const a = await hookServer();
    await assert.rejects(startServer({ port: 0, version: 'x', source: quietSource(), stateDir: a.stateDir }), /already running/);
    const h = runHook('permission', { stateDir: a.stateDir, stdin: permissionStdin('Bash', { command: 'ls' }) });
    await openWaitId(a);
    h.child.kill();
    await h.exit;
    await a.server.close();
  });

  it('a state folder that is a link is refused (nothing is written through it)', async () => {
    const real = tempDir('real');
    const link = path.join(tempDir('link'), 'atalaya');
    symlinkSync(real, link);
    await assert.rejects(startServer({ port: 0, version: 'x', source: quietSource(), stateDir: link }), /not a folder/);
    assert.deepEqual(statSync(real).isDirectory(), true);
    unlinkSync(link);
    writeFileSync(path.join(real, 'x'), '');
  });
});

describe('view-only and demo: nothing writes', () => {
  it('--view-only: no socket, no token, answers and opening are 403', async () => {
    const v = await hookServer({ viewOnly: true });
    try {
      assert.throws(() => lstatSync(path.join(v.stateDir, 'run', 'hooks.sock')));
      const reply = await answer(v, '0123456789abcdef', { decision: 'allow' });
      assert.equal(reply.status, 403);
      assert.equal((JSON.parse(reply.text) as { error: string }).error, 'view_only');
      const open = await post(v, '/api/terminals', { folderId: '0123456789abcdef', name: 'x', task: 'y' });
      assert.equal(open.status, 403);
    } finally {
      await v.server.close();
    }
  });

  it('demo mode: the same, and the snapshot says the page cannot write', async () => {
    const d = await hookServer({ demo: true, source: undefined });
    try {
      assert.throws(() => lstatSync(path.join(d.stateDir, 'run', 'hooks.sock')));
      assert.equal((await answer(d, '0123456789abcdef', { decision: 'allow' })).status, 403);
      const state = JSON.parse((await raw({ port: d.server.port, path: '/api/state', headers: { ...pageAuth(d), 'Content-Type': 'application/json' } })).text) as { can: unknown };
      assert.deepEqual(state.can, { answer: false, open: false });
    } finally {
      await d.server.close();
    }
  });
});
