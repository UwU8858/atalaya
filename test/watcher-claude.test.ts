import assert from 'node:assert/strict';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { Claude, claudeEnvironment, resolveClaude } from '../src/watcher/claude.ts';
import { allowedEnvironment, resolveExecutable, runProcess } from '../src/util/process.ts';
import { readAgents } from '../src/watcher/agents.ts';

const SESSION_A = '11111111-1111-4111-8111-111111111111';

let root = '';
let fake = '';
let leaky = '';
let slow = '';

async function script(name: string, body: string): Promise<string> {
  const file = path.join(root, name);
  await writeFile(file, `#!/bin/sh\n${body}\n`);
  await chmod(file, 0o755);
  return file;
}

before(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'atalaya-test-claude-'));
  fake = await script(
    'fake-claude',
    `if [ "$1" = "--version" ]; then echo "9.9.9 (Fake Code)"; exit 0; fi
if [ "$1" = "agents" ] && [ "$2" = "--json" ] && [ "$3" = "--all" ]; then
  echo '[{"sessionId":"${SESSION_A}","kind":"interactive","status":"idle"}]'
  exit 0
fi
echo "unexpected args: $*" >&2
exit 2`,
  );
  // Prints how many CLAUDE*/ANTHROPIC_* variables it received, plus whether DISABLE_AUTOUPDATER arrived.
  leaky = await script(
    'leaky-claude',
    `n=$(env | grep -c -E '^(CLAUDE|ANTHROPIC_)')
echo "[$n, \\"$DISABLE_AUTOUPDATER\\"]"`,
  );
  slow = await script('slow-claude', 'sleep 30');
});

after(async () => {
  await rm(root, { recursive: true, force: true });
});

test('allowedEnvironment drops everything outside the list, CLAUDE_* and ANTHROPIC_* included', () => {
  const env = allowedEnvironment({
    PATH: '/usr/bin',
    HOME: '/tmp/atalaya-test-home',
    ANTHROPIC_API_KEY: 'x',
    CLAUDE_CONFIG_DIR: 'y',
    CLAUDECODE: '1',
    SECRET_TOKEN: 'z',
  });
  assert.deepEqual(env, { PATH: '/usr/bin', HOME: '/tmp/atalaya-test-home' });
});

test('claudeEnvironment adds DISABLE_AUTOUPDATER=1', () => {
  assert.equal(claudeEnvironment({ PATH: '/usr/bin' }).DISABLE_AUTOUPDATER, '1');
});

test('resolveExecutable accepts absolute executables and PATH lookups, and rejects the rest', () => {
  assert.equal(resolveExecutable(fake), fake);
  assert.equal(resolveExecutable('fake-claude', root), fake);
  assert.equal(resolveExecutable('fake-claude', 'relative/folder'), null);
  assert.equal(resolveExecutable('./fake-claude', root), null);
  assert.equal(resolveExecutable(path.join(root, 'missing')), null);
});

test('resolveClaude finds claude on the given PATH', async () => {
  const dir = await mkdtemp(path.join(root, 'bin-'));
  const target = path.join(dir, 'claude');
  await writeFile(target, '#!/bin/sh\nexit 0\n');
  await chmod(target, 0o755);
  assert.equal(resolveClaude(path.join(root, 'no-home'), dir), target);
});

test('Claude.agents runs `agents --json --all` and the output parses', async () => {
  const claude = new Claude({ home: root, cwd: root, executable: fake });
  const result = await claude.agents();
  assert.ok(result);
  assert.equal(result.code, 0);
  assert.equal(result.timedOut, false);
  const reading = readAgents(result.stdout);
  assert.equal(reading?.agents[0]?.sessionId, SESSION_A);
});

test('Claude.version extracts the version number', async () => {
  const claude = new Claude({ home: root, cwd: root, executable: fake });
  assert.equal(await claude.version(), '9.9.9');
});

test('Claude returns null when there is no executable', async () => {
  const claude = new Claude({ home: root, cwd: root, executable: null });
  assert.equal(claude.executable, null);
  assert.equal(await claude.agents(), null);
  assert.equal(await claude.version(), null);
});

test('children never receive CLAUDE_* or ANTHROPIC_* variables', async () => {
  const names = ['CLAUDE_ATALAYA_TEST', 'ANTHROPIC_ATALAYA_TEST', 'CLAUDECODE'];
  const saved = names.map((name) => process.env[name]);
  for (const name of names) process.env[name] = 'leak';
  try {
    const claude = new Claude({ home: root, cwd: root, executable: leaky });
    const result = await claude.agents();
    assert.deepEqual(JSON.parse(result?.stdout ?? 'null'), [0, '1']);
  } finally {
    for (const [i, name] of names.entries()) {
      const value = saved[i];
      if (value === undefined) Reflect.deleteProperty(process.env, name);
      else process.env[name] = value;
    }
  }
});

test('runProcess kills a process that passes its deadline', async () => {
  const result = await runProcess(slow, [], { timeoutMs: 200 });
  assert.equal(result.timedOut, true);
  assert.ok(result.ms < 5_000);
});

test('runProcess caps the output and reports it', async () => {
  const noisy = await script('noisy', 'i=0; while [ $i -lt 500 ]; do echo "0123456789"; i=$((i+1)); done');
  const result = await runProcess(noisy, [], { timeoutMs: 5_000, maxBytes: 100 });
  assert.equal(result.stdout.length, 100);
  assert.equal(result.truncated, true);
});

test('runProcess reports a start error instead of throwing, and rejects relative paths', async () => {
  const result = await runProcess(path.join(root, 'does-not-exist'), [], { timeoutMs: 1_000 });
  assert.match(result.error ?? '', /ENOENT/);
  await assert.rejects(runProcess('claude', [], { timeoutMs: 1_000 }), /absolute/);
});
