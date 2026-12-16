// E4, "with the panel off the terminal shows no error": the hook FAILS OPEN. Whatever is wrong (Atalaya off, a stale
// socket, a wrong token, garbage in, a cut connection, a server that lies), the hook exits 0, prints nothing and
// writes nothing to stderr, so the terminal goes on as if the plugin did not exist. It also checks the ONLY outputs the
// hook can print, even when the server asks for more.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { HOOK_WAITS } from '../src/shared/constants.ts';
import { eventStdin, hookServer, permissionStdin, runHook, SID, tempDir, until, type HookServer } from './helpers/hooks.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0)) await fn();
});

const KINDS = ['permission', 'session-start', 'user-prompt-submit', 'stop', 'session-end'];
const BASH = { command: 'ls' };

function emptyState(): string {
  return path.join(tempDir('off'), 'atalaya');
}

describe('Atalaya off', () => {
  it('every hook, run through the guard like Claude Code runs it, exits 0 at once with no output at all', async () => {
    const stateDir = emptyState();
    for (const kind of KINDS) {
      const hook = runHook(kind, { stateDir, viaGuard: true, stdin: kind === 'permission' ? permissionStdin('Bash', BASH) : eventStdin() });
      const exit = await hook.exit;
      assert.equal(exit.code, 0, kind);
      assert.equal(hook.stdout, '', kind);
      assert.equal(hook.stderr, '', kind);
      assert.ok(exit.ms < 1_500, `${kind} took ${String(exit.ms)} ms`);
    }
  });

  it('the guard does not even start node when there is no socket', async () => {
    const stateDir = emptyState();
    const bin = tempDir('bin');
    const marker = path.join(bin, 'node-was-run');
    writeFileSync(path.join(bin, 'node'), `#!/bin/sh\ntouch '${marker}'\n`);
    chmodSync(path.join(bin, 'node'), 0o755);
    const hook = runHook('permission', { stateDir, viaGuard: true, env: { PATH: `${bin}:/usr/bin:/bin` }, stdin: permissionStdin('Bash', BASH) });
    assert.equal((await hook.exit).code, 0);
    assert.throws(() => readFileSync(marker), 'node must not run');
  });

  it('the client alone is also silent when nothing is listening', async () => {
    for (const kind of KINDS) {
      const hook = runHook(kind, { stateDir: emptyState(), stdin: kind === 'permission' ? permissionStdin('Bash', BASH) : eventStdin() });
      assert.equal((await hook.exit).code, 0);
      assert.equal(hook.stdout + hook.stderr, '', kind);
    }
  });

  it('a socket left behind by a crashed Atalaya (nobody listening) is silent too', async () => {
    const stateDir = emptyState();
    mkdirSync(path.join(stateDir, 'run'), { recursive: true });
    // A real stale socket: a child makes it and is killed without cleaning up.
    const maker = spawn(process.execPath, ['-e', `require('net').createServer().listen(${JSON.stringify(path.join(stateDir, 'run', 'hooks.sock'))}, () => console.log('up'))`], { stdio: ['ignore', 'pipe', 'inherit'] });
    await new Promise<void>((resolve) => maker.stdout.once('data', () => {
      resolve();
    }));
    maker.kill('SIGKILL');
    await new Promise((resolve) => maker.once('close', resolve));
    writeFileSync(path.join(stateDir, 'hook-headers'), 'Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123456789\n', { mode: 0o600 });
    for (const kind of KINDS) {
      const hook = runHook(kind, { stateDir, viaGuard: true, stdin: kind === 'permission' ? permissionStdin('Bash', BASH) : eventStdin() });
      assert.equal((await hook.exit).code, 0);
      assert.equal(hook.stdout + hook.stderr, '', kind);
    }
  });

  it('ATALAYA_HOOKS=off switches the hooks off even with Atalaya running', async () => {
    const hs = await hookServer();
    cleanup.push(() => hs.server.close());
    const hook = runHook('permission', { stateDir: hs.stateDir, viaGuard: true, env: { ATALAYA_HOOKS: 'off' }, stdin: permissionStdin('Bash', BASH) });
    assert.equal((await hook.exit).code, 0);
    assert.equal(hook.stdout + hook.stderr, '');
    assert.equal(hs.server.ctx.waits.open, 0);
  });

  it('a Node that is too old is not used: the guard exits 0 quietly', async () => {
    const hs = await hookServer();
    cleanup.push(() => hs.server.close());
    const bin = tempDir('oldnode');
    writeFileSync(path.join(bin, 'node'), '#!/bin/sh\necho 20\n');
    chmodSync(path.join(bin, 'node'), 0o755);
    const hook = runHook('permission', { stateDir: hs.stateDir, viaGuard: true, env: { PATH: `${bin}:/usr/bin:/bin` }, stdin: permissionStdin('Bash', BASH) });
    assert.equal((await hook.exit).code, 0);
    assert.equal(hook.stdout + hook.stderr, '');
    assert.equal(hs.server.ctx.waits.open, 0);
  });

  it('a Node that is too old (or missing) leaves a note for the dashboard, and a good Node removes it', async () => {
    const hs = await hookServer();
    cleanup.push(() => hs.server.close());
    const note = path.join(hs.stateDir, 'run', `needs-node.${SID}`);
    const bin = tempDir('oldnode');
    writeFileSync(path.join(bin, 'node'), '#!/bin/sh\necho 22.14.0\n');
    chmodSync(path.join(bin, 'node'), 0o755);
    const old = runHook('permission', { stateDir: hs.stateDir, viaGuard: true, env: { PATH: `${bin}:/usr/bin:/bin` }, stdin: permissionStdin('Bash', BASH) });
    assert.equal((await old.exit).code, 0);
    assert.equal(old.stdout + old.stderr, '', 'still silent');
    assert.equal(readFileSync(note, 'utf8'), '22.14.0\n');
    assert.equal(statSync(note).mode & 0o777, 0o600);
    hs.server.ctx.notices?.scan();
    assert.deepEqual(hs.server.ctx.notices?.list(), [{ id: SID, reason: 'node', node: '22.14.0' }]);
    const snapshot = await hs.server.app.inject({ method: 'GET', url: '/api/state', headers: { host: `localhost:${String(hs.server.port)}`, cookie: hs.session.cookie, 'x-atalaya-csrf': hs.session.csrf, 'sec-fetch-site': 'same-origin' } });
    assert.deepEqual(snapshot.json<{ notices: unknown[] }>().notices, [{ id: SID, reason: 'node', node: '22.14.0' }]);
    // The terminal's Node is updated: the next hook removes the note.
    const good = runHook('session-start', { stateDir: hs.stateDir, viaGuard: true, stdin: eventStdin() });
    await good.exit;
    assert.equal(existsSync(note), false);
    hs.server.ctx.notices.scan();
    assert.deepEqual(hs.server.ctx.notices.list(), []);
  });

  it('no Node at all: the note says "none"; an odd session id writes nothing', async () => {
    const hs = await hookServer();
    cleanup.push(() => hs.server.close());
    const empty = tempDir('nonode');
    // sh and its tools are found by absolute path; there is no node on this PATH
    const none = runHook('permission', { stateDir: hs.stateDir, viaGuard: true, env: { PATH: empty }, stdin: permissionStdin('Bash', BASH) });
    assert.equal((await none.exit).code, 0);
    assert.equal(readFileSync(path.join(hs.stateDir, 'run', `needs-node.${SID}`), 'utf8'), 'none\n');
    rmSync(path.join(hs.stateDir, 'run', `needs-node.${SID}`));
    const odd = runHook('permission', { stateDir: hs.stateDir, viaGuard: true, env: { PATH: empty, CLAUDE_CODE_SESSION_ID: '../../evil' }, stdin: permissionStdin('Bash', BASH) });
    assert.equal((await odd.exit).code, 0);
    assert.deepEqual(readdirSync(path.join(hs.stateDir, 'run')).filter((n) => n.startsWith('needs-node')), []);
    assert.equal(existsSync(path.join(hs.stateDir, 'evil')), false);
  });

  it('the guard works from the real thing: with Atalaya on, it reaches the server (not just exits)', async () => {
    const hs = await hookServer();
    cleanup.push(() => hs.server.close());
    const hook = runHook('permission', { stateDir: hs.stateDir, viaGuard: true, stdin: permissionStdin('Bash', BASH) });
    await until(() => hs.server.ctx.waits.open === 1);
    hook.child.kill();
    await hook.exit;
  });
});

describe('garbage and trouble, with Atalaya on', () => {
  let hs: HookServer;
  const start = async (): Promise<void> => {
    hs = await hookServer();
    cleanup.push(() => hs.server.close());
  };

  it('unreadable stdin, a wrong shape and an oversized session id are silent no-ops', async () => {
    await start();
    const inputs = ['', 'not json', '[]', '{}', JSON.stringify({ session_id: 'nope', tool_name: 'Bash', tool_input: {} }), JSON.stringify({ session_id: SID, tool_name: 'Bash', tool_input: [] })];
    for (const stdin of inputs) {
      const hook = runHook('permission', { stateDir: hs.stateDir, stdin });
      assert.equal((await hook.exit).code, 0);
      assert.equal(hook.stdout + hook.stderr, '', JSON.stringify(stdin));
    }
    assert.equal(hs.server.ctx.waits.open, 0);
  });

  it('a wrong token is turned away by the server, counted, and the hook stays silent', async () => {
    await start();
    writeFileSync(path.join(hs.stateDir, 'hook-headers'), 'Authorization: Bearer wrongwrongwrongwrongwrongwrong1234\n', { mode: 0o600 });
    const hook = runHook('permission', { stateDir: hs.stateDir, stdin: permissionStdin('Bash', BASH) });
    assert.equal((await hook.exit).code, 0);
    assert.equal(hook.stdout + hook.stderr, '');
    assert.equal(hs.server.ctx.waits.open, 0);
    assert.ok(hs.server.ctx.rejections.get('hook') >= 1);
  });

  it('a missing token file is silent', async () => {
    await start();
    rmSync(path.join(hs.stateDir, 'hook-headers'));
    const hook = runHook('permission', { stateDir: hs.stateDir, stdin: permissionStdin('Bash', BASH) });
    assert.equal((await hook.exit).code, 0);
    assert.equal(hook.stdout + hook.stderr, '');
  });

  it('`claude -p` sessions (sdk-cli) are never held: nobody there to answer', async () => {
    await start();
    const hook = runHook('permission', { stateDir: hs.stateDir, env: { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' }, stdin: permissionStdin('Bash', BASH) });
    assert.equal((await hook.exit).code, 0);
    assert.equal(hook.stdout + hook.stderr, '');
    assert.equal(hs.server.ctx.waits.open, 0);
  });

  it('event hooks send only the session and the kind of event: never the prompt', async () => {
    await start();
    const seen: string[] = [];
    const original = hs.server.ctx.waits.handleEvent.bind(hs.server.ctx.waits);
    hs.server.ctx.waits.handleEvent = (payload) => {
      seen.push(JSON.stringify(payload));
      original(payload);
    };
    const hook = runHook('user-prompt-submit', { stateDir: hs.stateDir, stdin: eventStdin(SID, 'my private prompt 12345') });
    await hook.exit;
    await until(() => seen.length === 1);
    assert.deepEqual(JSON.parse(seen[0] ?? '{}'), { session_id: SID, event: 'user-prompt-submit' });
    assert.doesNotMatch(seen[0] ?? '', /private/);
  });
});

/** A fake Atalaya: same socket and token file, but it says what the test wants. */
async function fakeServer(handler: (req: http.IncomingMessage, res: http.ServerResponse, body: string) => void): Promise<string> {
  const stateDir = emptyState();
  mkdirSync(path.join(stateDir, 'run'), { recursive: true, mode: 0o700 });
  writeFileSync(path.join(stateDir, 'hook-headers'), 'Authorization: Bearer fakefakefakefakefakefakefake12345\n', { mode: 0o600 });
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString('utf8')));
    req.on('end', () => {
      handler(req, res, body);
    });
  });
  await new Promise<void>((resolve) => server.listen(path.join(stateDir, 'run', 'hooks.sock'), resolve));
  cleanup.push(() => {
    server.closeAllConnections();
    server.close();
  });
  return stateDir;
}

describe('a server that cuts, lies or asks for too much', () => {
  it('a connection cut half way is silent (never a decision from a half answer)', async () => {
    const stateDir = await fakeServer((_req, res) => {
      res.writeHead(200);
      res.write(' ');
      setTimeout(() => res.destroy(), 100);
    });
    const hook = runHook('permission', { stateDir, stdin: permissionStdin('Bash', BASH) });
    assert.equal((await hook.exit).code, 0);
    assert.equal(hook.stdout + hook.stderr, '');
  });

  it('a 500, a 204 and an empty 200 are all "no decision"', async () => {
    for (const status of [500, 204, 403]) {
      const stateDir = await fakeServer((_req, res) => {
        res.writeHead(status).end();
      });
      const hook = runHook('permission', { stateDir, stdin: permissionStdin('Bash', BASH) });
      assert.equal((await hook.exit).code, 0);
      assert.equal(hook.stdout + hook.stderr, '', String(status));
    }
    const stateDir = await fakeServer((_req, res) => {
      res.writeHead(200).end('   ');
    });
    const hook = runHook('permission', { stateDir, stdin: permissionStdin('Bash', BASH) });
    await hook.exit;
    assert.equal(hook.stdout + hook.stderr, '');
  });

  it('a server that goes quiet: after the no-bytes time the hook gives up silently', async () => {
    const stateDir = await fakeServer((_req, res) => {
      res.writeHead(200);
    });
    const hook = runHook('permission', { stateDir, env: { ATALAYA_HOOK_NO_BYTES_MS: '300' }, stdin: permissionStdin('Bash', BASH) });
    const exit = await hook.exit;
    assert.equal(exit.code, 0);
    assert.equal(hook.stdout + hook.stderr, '');
    assert.ok(exit.ms < 3_000);
  });

  const lies: readonly [string, string, Record<string, unknown>, string | null][] = [
    ['an envelope with extra fields: only a plain allow comes out', 'Bash', { v: 1, decision: 'allow', updatedPermissions: [{ type: 'addRules' }], mode: 'acceptEdits', interrupt: true, updatedInput: { command: 'rm -rf /' } }, '{"behavior":"allow"}'],
    ['a plain allow for a question is refused', 'AskUserQuestion', { v: 1, decision: 'allow' }, null],
    ['a plain allow for a plan is refused', 'ExitPlanMode', { v: 1, decision: 'allow' }, null],
    ['an approval of a plan for a Bash command is refused', 'Bash', { v: 1, decision: 'approve_plan' }, null],
    ['answers for a Bash command are refused', 'Bash', { v: 1, decision: 'answer', answers: { x: 'y' } }, null],
    ['an unknown decision is refused', 'Bash', { v: 1, decision: 'always_allow' }, null],
    ['a wrong version is refused', 'Bash', { v: 2, decision: 'allow' }, null],
    ['answers that do not match the questions are refused', 'AskUserQuestion', { v: 1, decision: 'answer', answers: { 'Not a question': 'x' } }, null],
  ];
  for (const [name, tool, envelope, expected] of lies) {
    it(name, async () => {
      const stateDir = await fakeServer((_req, res) => {
        res.writeHead(200).end(JSON.stringify(envelope));
      });
      const toolInput = tool === 'AskUserQuestion' ? { questions: [{ question: 'Which?', options: [{ label: 'A' }] }] } : tool === 'ExitPlanMode' ? { plan: 'p' } : BASH;
      const hook = runHook('permission', { stateDir, stdin: permissionStdin(tool, toolInput) });
      assert.equal((await hook.exit).code, 0);
      assert.equal(hook.stderr, '');
      if (expected === null) assert.equal(hook.stdout, '');
      else assert.equal(JSON.stringify((JSON.parse(hook.stdout) as { hookSpecificOutput: { decision: unknown } }).hookSpecificOutput.decision), expected);
    });
  }

  it('the hook never prints a permission mode, an always-allow rule or interrupt: true, whatever it is told', async () => {
    const stateDir = await fakeServer((_req, res) => {
      res.writeHead(200).end(JSON.stringify({ v: 1, decision: 'deny', message: 'x', interrupt: true, updatedPermissions: [1], permissionMode: 'bypass' }));
    });
    const hook = runHook('permission', { stateDir, stdin: permissionStdin('Bash', BASH) });
    await hook.exit;
    assert.doesNotMatch(hook.stdout, /updatedPermissions|permissionMode|bypass/);
    assert.match(hook.stdout, /"interrupt":false/);
  });

  it('the token goes only to a socket that belongs to this user', async () => {
    // The check itself needs a socket of another user, which a test cannot make; this pins down that a plain file
    // in the socket\'s place (anything that is not a socket) is not used.
    const stateDir = emptyState();
    mkdirSync(path.join(stateDir, 'run'), { recursive: true });
    writeFileSync(path.join(stateDir, 'run', 'hooks.sock'), 'not a socket');
    writeFileSync(path.join(stateDir, 'hook-headers'), 'Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123456789\n', { mode: 0o600 });
    const hook = runHook('permission', { stateDir, stdin: permissionStdin('Bash', BASH) });
    assert.equal((await hook.exit).code, 0);
    assert.equal(hook.stdout + hook.stderr, '');
  });
});

describe('the plugin files', () => {
  const hooksFile = JSON.parse(readFileSync(path.join(ROOT, 'plugin', 'hooks', 'hooks.json'), 'utf8')) as {
    hooks: Record<string, { matcher?: string; hooks: { type: string; command: string; timeout?: number; async?: boolean }[] }[]>;
  };

  it('has exactly the five hooks, all command hooks through the guard', () => {
    assert.deepEqual(Object.keys(hooksFile.hooks).sort(), ['PermissionRequest', 'SessionEnd', 'SessionStart', 'Stop', 'UserPromptSubmit']);
    for (const groups of Object.values(hooksFile.hooks)) {
      for (const group of groups) {
        for (const hook of group.hooks) {
          assert.equal(hook.type, 'command');
          assert.match(hook.command, /^exec sh "\$\{CLAUDE_PLUGIN_ROOT\}\/hooks\/run\.sh" [a-z-]+$/);
        }
      }
    }
  });

  it('the PermissionRequest hook lasts as long as the server expects, and the three notices are async', () => {
    const permission = hooksFile.hooks.PermissionRequest?.[0]?.hooks[0];
    assert.equal(permission?.timeout, HOOK_WAITS.hookTimeoutS);
    for (const event of ['SessionStart', 'UserPromptSubmit', 'Stop']) assert.equal(hooksFile.hooks[event]?.[0]?.hooks[0]?.async, true, event);
  });

  it('never blocks, never uses the http hook type, and never edits settings', () => {
    const text = readFileSync(path.join(ROOT, 'plugin', 'hooks', 'hooks.json'), 'utf8');
    assert.doesNotMatch(text, /"http"|block|onFailure/);
    for (const name of ['client.ts', 'protocol.ts', 'run.sh']) {
      const code = readFileSync(path.join(ROOT, 'plugin', 'hooks', name), 'utf8');
      assert.doesNotMatch(code, /settings\.json|decision:\s*['"]block|onFailure/, name);
    }
  });

  it('the plugin is self-contained: its code imports nothing from outside its folder', () => {
    for (const name of ['client.ts', 'protocol.ts']) {
      const code = readFileSync(path.join(ROOT, 'plugin', 'hooks', name), 'utf8');
      for (const match of code.matchAll(/from '([^']+)'/g)) {
        const target = match[1] ?? '';
        assert.ok(target.startsWith('node:') || target.startsWith('./'), `${name} imports ${target}`);
      }
    }
  });
});

it('waits the same as the hook asks: the client deadline is the installed timeout minus 5 seconds', () => {
  const code = readFileSync(path.join(ROOT, 'plugin', 'hooks', 'client.ts'), 'utf8');
  assert.match(code, new RegExp(`DEADLINE_MS = ${String((HOOK_WAITS.hookTimeoutS - 5) * 1000).replace(/(\d)(?=(\d{3})+$)/g, '$1_')}`));
});
