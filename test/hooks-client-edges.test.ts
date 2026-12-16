// The edges of the hook client, each one checked against a fake Atalaya: input that is too big or not what it should be,
// a server that goes quiet, a deadline, a parent that went away. In every case the hook ends with 0 and prints nothing.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { CLIENT, eventStdin, permissionStdin, runHook, tempDir } from './helpers/hooks.ts';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const fn of cleanup.splice(0)) fn();
});

interface Fake {
  readonly stateDir: string;
  readonly seen: string[];
}

/** A fake Atalaya (same socket and token file) that answers as the test says; `seen` has the bodies it got. */
async function fake(handler: (req: http.IncomingMessage, res: http.ServerResponse) => void): Promise<Fake> {
  const stateDir = path.join(tempDir('edges'), 'atalaya');
  mkdirSync(path.join(stateDir, 'run'), { recursive: true, mode: 0o700 });
  writeFileSync(path.join(stateDir, 'hook-headers'), 'Authorization: Bearer fakefakefakefakefakefakefake12345\n', { mode: 0o600 });
  const seen: string[] = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString('utf8')));
    req.on('end', () => {
      seen.push(body);
      handler(req, res);
    });
  });
  await new Promise<void>((resolve) => server.listen(path.join(stateDir, 'run', 'hooks.sock'), resolve));
  cleanup.push(() => {
    server.closeAllConnections();
    server.close();
  });
  return { stateDir, seen };
}

const BASH = { command: 'ls' };
const quiet = (hook: { stdout: string; stderr: string }): void => {
  assert.equal(hook.stdout + hook.stderr, '');
};

describe('input the hook client does not accept', () => {
  it('an event with input that is not JSON, has no session or a session that is not a UUID sends nothing', async () => {
    const f = await fake((_req, res) => res.writeHead(204).end());
    for (const stdin of ['not json', '{}', JSON.stringify({ session_id: 'nope' }), JSON.stringify({ session_id: 7 })]) {
      const hook = runHook('stop', { stateDir: f.stateDir, stdin });
      assert.equal((await hook.exit).code, 0);
      quiet(hook);
    }
    assert.deepEqual(f.seen, []);
  });

  it('input of more than 16 MiB is dropped, for an event and for a permission', async () => {
    const f = await fake((_req, res) => res.writeHead(204).end());
    const huge = ' '.repeat(17 * 1024 * 1024);
    for (const kind of ['stop', 'permission']) {
      const hook = runHook(kind, { stateDir: f.stateDir, stdin: huge });
      assert.equal((await hook.exit).code, 0);
      quiet(hook);
    }
    assert.deepEqual(f.seen, []);
  });

  it('an unknown kind of hook does nothing', async () => {
    const f = await fake((_req, res) => res.writeHead(204).end());
    const hook = runHook('bogus', { stateDir: f.stateDir, stdin: eventStdin() });
    assert.equal((await hook.exit).code, 0);
    quiet(hook);
    assert.deepEqual(f.seen, []);
  });
});

describe('a server that goes quiet', () => {
  it('45 seconds without a byte is shortened by the test: the hook gives up and the terminal asks as usual', async () => {
    const f = await fake(() => undefined);
    const hook = runHook('permission', { stateDir: f.stateDir, env: { ATALAYA_HOOK_NO_BYTES_MS: '300' }, stdin: permissionStdin('Bash', BASH) });
    const exit = await hook.exit;
    assert.equal(exit.code, 0);
    assert.ok(exit.ms < 5_000, `it waited ${String(exit.ms)} ms`);
    quiet(hook);
    assert.equal(f.seen.length, 1);
  });

  it('a server that keeps sending heartbeats still hits the deadline of the hook', async () => {
    const f = await fake((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      const beat = setInterval(() => res.write(' '), 50);
      res.on('close', () => { clearInterval(beat); });
    });
    const hook = runHook('permission', { stateDir: f.stateDir, env: { ATALAYA_HOOK_DEADLINE_MS: '600' }, stdin: permissionStdin('Bash', BASH) });
    const exit = await hook.exit;
    assert.equal(exit.code, 0);
    assert.ok(exit.ms < 5_000, `it waited ${String(exit.ms)} ms`);
    quiet(hook);
  });

  it('answers that are not a decision (204, 403, an empty 200) end with no output', async () => {
    for (const reply of [(res: http.ServerResponse) => res.writeHead(204).end(), (res: http.ServerResponse) => res.writeHead(403).end('no'), (res: http.ServerResponse) => res.writeHead(200).end('   ')]) {
      const f = await fake((_req, res) => reply(res));
      const hook = runHook('permission', { stateDir: f.stateDir, stdin: permissionStdin('Bash', BASH) });
      assert.equal((await hook.exit).code, 0);
      quiet(hook);
    }
  });

  it('when Claude Code itself is gone, nobody waits any more: the hook leaves within a few seconds', async () => {
    const f = await fake(() => undefined);
    const dead = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' });
    const hook = runHook('permission', { stateDir: f.stateDir, env: { CLAUDE_PID: dead.stdout }, stdin: permissionStdin('Bash', BASH) });
    const exit = await hook.exit;
    assert.equal(exit.code, 0);
    assert.ok(exit.ms < 6_000, `it waited ${String(exit.ms)} ms`);
    quiet(hook);
  });
});

describe('the client started in unusual ways', () => {
  /** The client run by hand with only the variables given (no CLAUDE_PID, for example). */
  const bare = (args: string[], env: Record<string, string>, stdin = ''): Promise<{ code: number | null; out: string }> =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, ['--no-warnings', CLIENT, ...args], { env: { PATH: process.env.PATH ?? '', ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
      let out = '';
      child.stdout.on('data', (c: Buffer) => (out += c.toString('utf8')));
      child.stderr.on('data', (c: Buffer) => (out += c.toString('utf8')));
      child.stdin.on('error', () => undefined);
      child.stdin.end(stdin);
      child.on('close', (code) => {
        resolve({ code, out });
      });
    });

  it('with no argument, or with ATALAYA_HOOKS=off, it does nothing and says nothing', async () => {
    const f = await fake((_req, res) => res.writeHead(204).end());
    assert.deepEqual(await bare([], { ATALAYA_STATE_DIR: f.stateDir }), { code: 0, out: '' });
    assert.deepEqual(await bare(['permission'], { ATALAYA_STATE_DIR: f.stateDir, ATALAYA_HOOKS: 'off' }, permissionStdin('Bash', BASH)), { code: 0, out: '' });
    assert.deepEqual(f.seen, []);
  });

  it('without CLAUDE_PID, and with a session id that is not a UUID in the environment, it still asks (and sends no session header)', async () => {
    const headers: string[] = [];
    const f = await fake((req, res) => {
      headers.push(String(req.headers['x-atalaya-session']));
      res.writeHead(204).end();
    });
    const done = await bare(['permission'], { ATALAYA_STATE_DIR: f.stateDir, CLAUDE_CODE_SESSION_ID: 'not-a-uuid' }, permissionStdin('Bash', BASH));
    assert.deepEqual(done, { code: 0, out: '' });
    assert.deepEqual(headers, ['']);
  });
});
