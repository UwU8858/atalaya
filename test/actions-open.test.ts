// E5, opening a terminal: through the real server and the real live source, with a fake `claude` (a shell script). It checks
// where it opens, with which exact arguments, what happens when it fails, that the new terminal appears in the list, and
// the attacks on the route (no key, another Origin, ".." and links, $HOME, injection in the name and the task).
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { startServer, type RunningServer } from '../src/server/listen.ts';
import { login, pageHeaders, raw, type LoggedIn } from './helpers/http.ts';
import { sleep, tempDir, until } from './helpers/hooks.ts';
import * as t from './helpers/transcripts.ts';

let root = '';
let home = '';
let allowed = '';
let log = '';
let answer = '';
let fresh = '';
let flag = '';
let server: RunningServer;
let session: LoggedIn;
let folderId = '';

const NEW_SESSION = {
  pid: 4343,
  cwd: '',
  kind: 'background',
  startedAt: 2,
  sessionId: 'bbbbbbbb-1111-4222-8333-444444444444',
  name: 'docs-fix',
  status: 'busy',
};

beforeEach(async () => {
  root = realpathSync(tempDir('open'));
  home = path.join(root, 'home', 'me');
  allowed = path.join(root, 'work', 'allowed');
  for (const dir of [home, path.join(allowed, 'sub'), path.join(allowed, 'untrusted'), path.join(root, 'work', 'outside')]) mkdirSync(dir, { recursive: true });
  symlinkSync(path.join(root, 'work', 'outside'), path.join(allowed, 'link-out'));
  symlinkSync(home, path.join(allowed, 'link-home'));
  log = path.join(root, 'claude.log');
  answer = path.join(root, 'answer.json');
  fresh = path.join(root, 'fresh.json');
  flag = path.join(root, 'flag');
  writeFileSync(answer, '[]');
  const fake = path.join(root, 'claude');
  writeFileSync(
    fake,
    `#!/bin/sh
if [ "$1" = agents ]; then cat '${answer}'; exit 0; fi
{ echo "RUN pwd=$(pwd)"; for a in "$@"; do echo "ARG=$a"; done; env | grep -E '^(CLAUDE|ANTHROPIC)' | sed 's/^/ENV=/'; } >> '${log}'
case "$(pwd)" in *untrusted*) echo 'Error: Workspace not trusted' >&2; exit 1 ;; esac
[ -f '${flag}' ] && { sleep 1; }
[ -f '${flag}.fail' ] && { echo 'boom' >&2; exit 3; }
cp '${fresh}' '${answer}'
echo "backgrounded · abcd1234 · $3"
`,
  );
  chmodSync(fake, 0o755);
  const claude = t.fakeClaude(root);
  server = await startServer({
    port: 0,
    version: '0.0.0-test',
    home,
    folders: [allowed],
    live: { home: root, claudeDir: claude.claudeDir, claudeExecutable: fake, timings: { groupMs: 10, minGapMs: 50, safetyMs: 60_000 } },
  });
  session = await login(server);
  folderId = server.ctx.folders.list()[0]?.id ?? '';
  writeFileSync(fresh, JSON.stringify([{ ...NEW_SESSION, cwd: allowed }]));
});
afterEach(async () => {
  await server.close();
  rmSync(root, { recursive: true, force: true });
});

const authed = (extra: Record<string, string> = {}): Record<string, string> => pageHeaders(server, { Cookie: session.cookie, 'X-Atalaya-CSRF': session.csrf, ...extra });
const openWith = (headers: Record<string, string>, body: unknown): ReturnType<typeof raw> =>
  raw({ port: server.port, method: 'POST', path: '/api/terminals', headers, body: JSON.stringify(body) });
const open = (body: unknown, extra: Record<string, string> = {}): ReturnType<typeof raw> => openWith(authed(extra), body);
const good = (): { folderId: string; name: string; task: string } => ({ folderId, name: 'docs-fix', task: 'Update the README' });
const ran = (): string => (existsSync(log) ? readFileSync(log, 'utf8') : '');
const codeOf = (reply: { text: string }): string => (JSON.parse(reply.text) as { error: string }).error;

describe('opening a terminal', () => {
  it('lists the allowed folders by opaque id', async () => {
    const reply = await raw({ port: server.port, path: '/api/folders', headers: authed() });
    assert.equal(reply.status, 200);
    const body = JSON.parse(reply.text) as { folders: { id: string; name: string }[]; canOpen: boolean };
    assert.deepEqual(body.folders.map((f) => [f.id, f.name]), [[folderId, 'allowed']]);
    assert.equal(body.canOpen, true);
  });

  it('opens in the allowed folder with exactly the right command, and the new terminal shows up in the list', async () => {
    const reply = await open(good());
    assert.equal(reply.status, 202);
    assert.deepEqual(JSON.parse(reply.text), { ok: true, id: 'abcd1234', name: 'docs-fix', folder: 'allowed' });
    assert.equal(ran(), `RUN pwd=${allowed}\nARG=--bg\nARG=-n\nARG=docs-fix\nARG=--permission-mode\nARG=default\nARG=--\nARG=Task: Update the README\n`);
    // The list looks again soon after opening, and the terminal appears.
    await until(() => server.ctx.source.terminals().some((x) => x.name === 'docs-fix'), 5_000);
    const state = JSON.parse((await raw({ port: server.port, path: '/api/state', headers: authed() })).text) as { terminals: { name: string }[] };
    assert.deepEqual(state.terminals.map((x) => x.name), ['docs-fix']);
  });

  it('opens in a sub-folder, and the working folder is the real one', async () => {
    const reply = await open({ ...good(), subfolder: 'sub' });
    assert.equal(reply.status, 202);
    assert.match(ran(), new RegExp(`RUN pwd=${path.join(allowed, 'sub')}\\n`));
  });

  it('gives the new terminal no CLAUDE_* or ANTHROPIC_* variables of its own', async () => {
    await open(good());
    assert.doesNotMatch(ran(), /ENV=/);
  });

  it('a task with shell characters, quotes, newlines and "--" arrives as ONE argument and nothing runs', async () => {
    const nasty = `x"; touch ${path.join(root, 'pwned')} #\n$(touch ${path.join(root, 'pwned2')}) \`touch ${path.join(root, 'pwned3')}\` --permission-mode bypass`;
    const reply = await open({ ...good(), task: nasty });
    assert.equal(reply.status, 202);
    const lines = ran().split('\n').filter((l) => l.startsWith('ARG='));
    assert.equal(lines.length, 7, 'seven arguments, whatever the task holds (a newline only splits the log)');
    assert.equal(lines.at(-2), 'ARG=--');
    assert.ok(ran().includes(`ARG=Task: ${nasty.split('\n')[0] ?? ''}`));
    assert.ok(ran().endsWith('--permission-mode bypass\n'), 'the end of the task is still inside the same last argument');
    for (const name of ['pwned', 'pwned2', 'pwned3']) assert.equal(existsSync(path.join(root, name)), false, name);
  });

  it('says plainly when Claude Code does not trust the folder (Atalaya never accepts that for you)', async () => {
    const reply = await open({ ...good(), subfolder: 'untrusted' });
    assert.equal(reply.status, 409);
    assert.equal(codeOf(reply), 'not_trusted');
    assert.match(reply.text, /Open it once with claude/);
  });

  it('says so when claude fails, without leaking more than a short line', async () => {
    writeFileSync(`${flag}.fail`, '');
    const reply = await open(good());
    assert.equal(reply.status, 502);
    assert.equal(codeOf(reply), 'claude_failed');
    assert.match(reply.text, /boom/);
  });

  it('opens one terminal at a time', async () => {
    writeFileSync(flag, '');
    const [first, second] = await Promise.all([open(good()), sleep(150).then(() => open({ ...good(), name: 'other' }))]);
    assert.equal(first.status, 202);
    assert.equal(second.status, 409);
    assert.equal(codeOf(second), 'busy');
    assert.equal(ran().match(/RUN/g)?.length, 1);
  });
});

describe('attacks on opening', () => {
  const nothingRan = (): void => {
    assert.equal(ran(), '', 'claude must not have been run');
  };

  it('without the key, without the CSRF token, from another Origin or Host: turned away before anything runs', async () => {
    const noCookie = authed();
    delete noCookie.Cookie;
    assert.equal((await openWith(noCookie, good())).status, 401);
    const noCsrf = authed();
    delete noCsrf['X-Atalaya-CSRF'];
    assert.equal((await openWith(noCsrf, good())).status, 403);
    assert.equal((await open(good(), { Origin: 'http://evil.example.com' })).status, 403);
    assert.equal((await open(good(), { Origin: 'http://localhost:3000' })).status, 403);
    assert.equal((await open(good(), { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    assert.equal((await open(good(), { Host: 'evil.example.com' })).status, 421);
    assert.equal((await open(good(), { 'Content-Type': 'text/plain' })).status, 415);
    nothingRan();
  });

  it('".." and absolute paths in the sub-folder are refused', async () => {
    for (const subfolder of ['..', '../outside', 'sub/../..', '/etc', home, `${allowed}/sub`, '.', 'sub/../../outside']) {
      const reply = await open({ ...good(), subfolder });
      assert.ok(reply.status === 400 || reply.status === 404, `${subfolder}: ${String(reply.status)}`);
    }
    nothingRan();
  });

  it('a link that leaves the allowed folder is refused, even though it sits inside it', async () => {
    for (const subfolder of ['link-out', 'link-home']) {
      const reply = await open({ ...good(), subfolder });
      assert.equal(reply.status, 403, subfolder);
      assert.equal(codeOf(reply), 'outside_allowed_folder');
    }
    nothingRan();
  });

  it('a folder that was not in the list, the id of $HOME and a path instead of an id are refused', async () => {
    const other = await import('../src/actions/folders.ts');
    for (const id of [other.folderId(home), other.folderId(path.join(root, 'work', 'outside')), '0123456789abcdef']) assert.equal((await open({ ...good(), folderId: id })).status, 404, id);
    for (const id of [allowed, home, '/', '', '..']) assert.equal((await open({ ...good(), folderId: id })).status, 400, id);
    nothingRan();
  });

  it('$HOME itself cannot be the allowed folder: Atalaya will not even start with it', async () => {
    await assert.rejects(startServer({ port: 0, version: 'x', home, folders: [home], live: { home: root, claudeExecutable: null } }), /contains your home folder/);
    await assert.rejects(startServer({ port: 0, version: 'x', home, folders: [path.dirname(home)], live: { home: root, claudeExecutable: null } }), /contains your home folder/);
  });

  it('a name that tries to become an option, a task that is empty or huge: refused', async () => {
    for (const name of ['--permission-mode=bypass', '--dangerously-skip-permissions', '-x', 'a b', 'A', 'x'.repeat(41), 'a;touch x', '$(id)']) {
      const reply = await open({ ...good(), name });
      assert.equal(reply.status, 400, name);
    }
    nothingRan();
  });

  it('an empty, blank or huge task is refused', async () => {
    for (const task of ['', '   ', '\u0007', 'x'.repeat(2001)]) assert.equal((await open({ ...good(), task })).status, 400, task.slice(0, 5));
    nothingRan();
  });

  it('fields it does not know are refused: no extra arguments, no mode, no working folder of its own', async () => {
    for (const extra of [{ args: ['--settings', 'x'] }, { permissionMode: 'bypass' }, { cwd: '/' }, { model: 'x' }, { addDir: '/' }]) {
      assert.equal((await open({ ...good(), ...extra })).status, 400, JSON.stringify(extra));
    }
    nothingRan();
  });

  it('a flood of openings is stopped with 429', async () => {
    let status = 0;
    for (let i = 0; i < 14 && status !== 429; i++) status = (await open({ ...good(), name: `n${String(i)}`, subfolder: 'untrusted' })).status;
    assert.equal(status, 429);
  });
});

describe('opening is off when it cannot work', () => {
  it('without any --folder: no folder is allowed, canOpen is false', async () => {
    await server.close();
    server = await startServer({ port: 0, version: 'x', home, live: { home: root, claudeExecutable: path.join(root, 'claude') } });
    session = await login(server);
    const reply = await raw({ port: server.port, path: '/api/folders', headers: authed() });
    assert.deepEqual((JSON.parse(reply.text) as { folders: unknown[]; canOpen: boolean }), { folders: [], canOpen: false });
    assert.equal((await open({ ...good(), folderId: '0123456789abcdef' })).status, 404);
  });

  it('without claude on the computer: 503, and the folder check still happens first', async () => {
    await server.close();
    server = await startServer({ port: 0, version: 'x', home, folders: [allowed], live: { home: root, claudeExecutable: null } });
    session = await login(server);
    folderId = server.ctx.folders.list()[0]?.id ?? '';
    const reply = await open(good());
    assert.equal(reply.status, 503);
    assert.equal(codeOf(reply), 'no_claude');
    assert.equal((await open({ ...good(), subfolder: '..' })).status, 400);
  });
});
