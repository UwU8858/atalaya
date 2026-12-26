// Live state over server-sent events, demo data, and the command line.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { parseArgs } from '../src/cli.ts';
import { isTerminalState } from '../src/shared/state.ts';
import { createDemoSource } from '../src/server/demo.ts';
import { demoServer, login, pageHeaders, raw } from './helpers/http.ts';

/** Opens the event stream and resolves with the text received once `done` returns true. */
function readStream(port: number, headers: Record<string, string>, done: (text: string) => boolean, csrf?: string): Promise<{ status: number; text: string }> {
  // The page's EventSource cannot set headers: the CSRF token goes in the query.
  const route = csrf === undefined ? '/api/events' : `/api/events?csrf=${encodeURIComponent(csrf)}`;
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: route, headers }, (res) => {
      let text = '';
      const finish = (): void => {
        resolve({ status: res.statusCode ?? 0, text });
        req.destroy();
      };
      if ((res.statusCode ?? 0) !== 200) {
        res.on('data', (chunk: Buffer) => (text += chunk.toString('utf8')));
        res.on('end', finish);
        return;
      }
      res.on('data', (chunk: Buffer) => {
        text += chunk.toString('utf8');
        if (done(text)) finish();
      });
      res.on('end', finish);
    });
    req.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code !== 'ECONNRESET') reject(error);
    });
  });
}

describe('demo data', () => {
  it('has five invented terminals with valid states', () => {
    const terminals = createDemoSource().terminals();
    assert.equal(terminals.length, 5);
    for (const t of terminals) {
      assert.match(t.id, /^demo-\d{4}$/);
      assert.ok(isTerminalState(t.state));
    }
  });

  it('GET /api/state marks itself as demo', async () => {
    const server = await demoServer();
    try {
      const { cookie, csrf } = await login(server);
      const reply = await raw({ port: server.port, path: '/api/state', headers: pageHeaders(server, { Cookie: cookie, 'X-Atalaya-CSRF': csrf }) });
      const body = JSON.parse(reply.text) as { demo: boolean; terminals: unknown[] };
      assert.equal(body.demo, true);
      assert.equal(body.terminals.length, 5);
    } finally {
      await server.close();
    }
  });

  it('without --demo the server shows no terminals and does not pretend', async () => {
    const { startServer } = await import('../src/server/listen.ts');
    // No `claude` to run (and an empty home): the real source starts, finds nothing and says so.
    const server = await startServer({ port: 0, version: '0.0.0-test', live: { home: tmpdir(), claudeExecutable: null } });
    try {
      const { cookie, csrf } = await login(server);
      await new Promise((resolve) => setTimeout(resolve, 500));
      const reply = await raw({ port: server.port, path: '/api/state', headers: pageHeaders(server, { Cookie: cookie, 'X-Atalaya-CSRF': csrf }) });
      const body = JSON.parse(reply.text) as { demo: boolean; terminals: unknown[]; flows: object; health: string };
      assert.deepEqual(body.terminals, []);
      assert.deepEqual(body.flows, {});
      assert.equal(body.demo, false);
      assert.equal(body.health, 'no_claude');
    } finally {
      await server.close();
    }
  });
});

describe('event stream', () => {
  it('sends hello and a snapshot, then live terminal changes', async () => {
    const server = await demoServer(25);
    try {
      const { cookie, csrf } = await login(server);
      const headers = { Host: `localhost:${String(server.port)}`, Cookie: cookie, 'Sec-Fetch-Site': 'same-origin' };
      const { status, text } = await readStream(server.port, headers, (t) => t.includes('event: terminal'), csrf);
      assert.equal(status, 200);
      assert.match(text, /retry: 2000/);
      assert.match(text, /event: hello/);
      assert.match(text, /event: snapshot/);
      assert.match(text, /event: terminal\ndata: \{"id":"demo-/);
    } finally {
      await server.close();
    }
  });

  it('refuses the stream without a session, from another site, or with a foreign Origin', async () => {
    const server = await demoServer();
    try {
      const { cookie, csrf } = await login(server);
      const host = `localhost:${String(server.port)}`;
      assert.equal((await readStream(server.port, { Host: host, 'Sec-Fetch-Site': 'same-origin' }, () => false, csrf)).status, 401);
      assert.equal((await readStream(server.port, { Host: host, Cookie: cookie, 'Sec-Fetch-Site': 'cross-site' }, () => false, csrf)).status, 403);
      assert.equal((await readStream(server.port, { Host: host, Cookie: cookie, 'Sec-Fetch-Site': 'none' }, () => false, csrf)).status, 403, 'the stream wants same-origin exactly');
      assert.equal((await readStream(server.port, { Host: host, Cookie: cookie, 'Sec-Fetch-Site': 'same-origin', Origin: 'http://evil.example.com' }, () => false, csrf)).status, 403);
      assert.equal((await readStream(server.port, { Host: host, Cookie: cookie, 'Sec-Fetch-Site': 'same-origin' }, () => false)).status, 403, 'a cookie without the CSRF token is not enough');
    } finally {
      await server.close();
    }
  });

  it('replays what a reconnecting client missed, and sends a snapshot when the epoch changed', async () => {
    const server = await demoServer();
    try {
      const { cookie, csrf } = await login(server);
      const headers = { Host: `localhost:${String(server.port)}`, Cookie: cookie, 'Sec-Fetch-Site': 'same-origin' };
      server.ctx.hub.publish('terminal', { id: 'demo-0001', changes: { lastLine: 'one' } });
      server.ctx.hub.publish('terminal', { id: 'demo-0001', changes: { lastLine: 'two' } });
      const epoch = server.ctx.hub.epoch;
      const replay = await readStream(server.port, { ...headers, 'Last-Event-ID': `${epoch}.1` }, (t) => t.includes('two'), csrf);
      assert.doesNotMatch(replay.text, /event: snapshot/);
      assert.match(replay.text, /"lastLine":"two"/);
      assert.doesNotMatch(replay.text, /"lastLine":"one"/);
      const stale = await readStream(server.port, { ...headers, 'Last-Event-ID': '000000000000.1' }, (t) => t.includes('event: snapshot'), csrf);
      assert.match(stale.text, /event: snapshot/);
    } finally {
      await server.close();
    }
  });

  it('closes the stream with a shutdown event when the session logs out', async () => {
    const server = await demoServer();
    try {
      const session = await login(server);
      const headers = { Host: `localhost:${String(server.port)}`, Cookie: session.cookie, 'Sec-Fetch-Site': 'same-origin' };
      const stream = readStream(server.port, headers, () => false, session.csrf);
      await new Promise((resolve) => setTimeout(resolve, 100));
      const out = await raw({ port: server.port, method: 'POST', path: '/api/logout', headers: pageHeaders(server, { Cookie: session.cookie, 'X-Atalaya-CSRF': session.csrf }), body: '{}' });
      assert.equal(out.status, 200);
      const { text } = await stream;
      assert.match(text, /event: shutdown/);
      const after = await raw({ port: server.port, path: '/api/state', headers: pageHeaders(server, { Cookie: session.cookie, 'X-Atalaya-CSRF': session.csrf }) });
      assert.equal(after.status, 401);
    } finally {
      await server.close();
    }
  });
});

describe('command line', () => {
  it('parses --port, --demo, --no-open', () => {
    assert.deepEqual(parseArgs(['--port', '5000', '--demo', '--no-open']), { port: 5000, demo: true, onlyUnder: null, folders: [], viewOnly: false, ctDir: null, budgetPerRun: 0.25, open: false, help: false, version: false });
    assert.deepEqual(parseArgs(['--port=0']), { port: 0, demo: false, onlyUnder: null, folders: [], viewOnly: false, ctDir: null, budgetPerRun: 0.25, open: true, help: false, version: false });
  });

  it('parses --folder (repeatable, absolute) and --view-only', () => {
    const parsed = parseArgs(['--folder', '/tmp/a', '--folder=/tmp/b', '--view-only']) as unknown as { folders: string[]; viewOnly: boolean };
    assert.deepEqual(parsed.folders, ['/tmp/a', '/tmp/b']);
    assert.equal(parsed.viewOnly, true);
    for (const argv of [['--folder'], ['--folder', 'relative'], ['--folder=']]) assert.ok('error' in parseArgs(argv), argv.join(' '));
  });

  it('parses --only-under and wants an absolute folder', () => {
    assert.equal((parseArgs(['--only-under', '/tmp/x']) as { onlyUnder: string }).onlyUnder, '/tmp/x');
    assert.equal((parseArgs(['--only-under=/tmp/y']) as { onlyUnder: string }).onlyUnder, '/tmp/y');
    for (const argv of [['--only-under'], ['--only-under', 'relative/dir'], ['--only-under=']]) assert.ok('error' in parseArgs(argv), argv.join(' '));
  });

  it('--only-under with a folder that does not exist (or a file) stops with a clear sentence, instead of an empty page', async () => {
    const bin = path.resolve(import.meta.dirname, '..', 'bin', 'atalaya.js');
    for (const folder of ['/atalaya-test/no-such-folder', bin]) {
      const child = spawn(process.execPath, [bin, '--only-under', folder, '--no-open', '--port', '0'], { stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: process.env.PATH ?? '' } });
      let err = '';
      child.stderr.on('data', (chunk: Buffer) => (err += chunk.toString('utf8')));
      const timer = setTimeout(() => child.kill(), 10_000);
      const [code] = (await once(child, 'exit')) as [number | null];
      clearTimeout(timer);
      assert.equal(code, 2, folder);
      assert.match(err, /--only-under .* is not a folder that exists\./);
    }
  });

  it('rejects a bad port and unknown options', () => {
    for (const argv of [['--port'], ['--port', 'abc'], ['--port', '70000'], ['--port', '-1'], ['--listen', '0.0.0.0'], ['--host', '0.0.0.0']]) {
      assert.ok('error' in parseArgs(argv), argv.join(' '));
    }
  });

  it('runs end to end: prints a link that works once, and stops on SIGTERM', async () => {
    const bin = path.resolve(import.meta.dirname, '..', 'bin', 'atalaya.js');
    const child = spawn(process.execPath, [bin, '--demo', '--no-open', '--port', '0'], { stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: process.env.PATH ?? '' } });
    let out = '';
    child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString('utf8')));
    const link = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => { reject(new Error(`no link printed: ${out}`)); }, 10_000);
      child.stdout.on('data', () => {
        const match = /(http:\/\/localhost:\d+\/#k=[A-Za-z0-9_-]+)/.exec(out);
        if (match?.[1] !== undefined) {
          clearTimeout(timer);
          resolve(match[1]);
        }
      });
    });
    try {
      const url = new URL(link);
      const port = Number(url.port);
      assert.match(out, /listening on 127\.0\.0\.1:/);
      const key = url.hash.slice('#k='.length);
      const headers = { Host: `localhost:${String(port)}`, Origin: `http://localhost:${String(port)}`, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' };
      const first = await raw({ port, method: 'POST', path: '/api/session', headers, body: JSON.stringify({ key }) });
      assert.equal(first.status, 200);
      assert.equal((JSON.parse(first.text) as { demo: boolean }).demo, true);
      const second = await raw({ port, method: 'POST', path: '/api/session', headers, body: JSON.stringify({ key }) });
      assert.equal(second.status, 401);
    } finally {
      const exited = new Promise<number | null>((resolve) => child.once('exit', (code) => { resolve(code); }));
      child.kill('SIGTERM');
      assert.equal(await exited, 0);
    }
  });

  it('exits with an error when the port is taken', async () => {
    const server = await demoServer();
    try {
      const bin = path.resolve(import.meta.dirname, '..', 'bin', 'atalaya.js');
      const child = spawn(process.execPath, [bin, '--demo', '--no-open', '--port', String(server.port)], { stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: process.env.PATH ?? '' } });
      let err = '';
      child.stderr.on('data', (chunk: Buffer) => (err += chunk.toString('utf8')));
      const code = await new Promise<number | null>((resolve) => child.once('exit', (c) => { resolve(c); }));
      assert.equal(code, 1);
      assert.match(err, /already in use/);
    } finally {
      await server.close();
    }
  });
});
