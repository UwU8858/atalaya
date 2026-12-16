import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import {
  aliveBySignal,
  isProcessAlive,
  normalizedStatus,
  processStartTime,
  readRegistry,
  readRegistryEntry,
} from '../src/watcher/registry.ts';

const SESSION_A = '11111111-1111-4111-8111-111111111111';
const SESSION_B = '22222222-2222-4222-8222-222222222222';

let root = '';
let sessionsDir = '';
let procDir = '';

/** A fake /proc/<pid>/stat whose field 22 (start time) is `start`; the command name has spaces and parentheses. */
async function fakeProc(pid: number, start: string): Promise<void> {
  const dir = path.join(procDir, String(pid));
  await mkdir(dir, { recursive: true });
  // Fields 1 and 2, then fields 3 (S) and 4..21 (18 values), then field 22.
  const middle = Array.from({ length: 18 }, () => '0').join(' ');
  await writeFile(path.join(dir, 'stat'), `${String(pid)} (my (fake) cmd) S ${middle} ${start} 0 0\n`);
}

before(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'atalaya-test-registry-'));
  sessionsDir = path.join(root, 'sessions');
  procDir = path.join(root, 'proc');
  await mkdir(sessionsDir);
  await mkdir(procDir);
});

after(async () => {
  await rm(root, { recursive: true, force: true });
});

test('processStartTime reads field 22 even when the command name has spaces and parentheses', async () => {
  await fakeProc(501, '987654');
  assert.equal(processStartTime(501, procDir), '987654');
  assert.equal(processStartTime(502, procDir), null);
});

test('isProcessAlive compares the recorded start time with the real one', async () => {
  await fakeProc(503, '111');
  assert.equal(isProcessAlive(503, '111', procDir), true);
  assert.equal(isProcessAlive(503, null, procDir), true);
  assert.equal(isProcessAlive(503, '222', procDir), false);
  assert.equal(isProcessAlive(999, null, procDir), false);
});

test('readRegistryEntry reads the fields it uses and ignores the rest', async () => {
  const file = path.join(sessionsDir, '601.json');
  await writeFile(
    file,
    JSON.stringify({
      pid: 601,
      sessionId: SESSION_A.toUpperCase(),
      kind: 'interactive',
      status: 'shell',
      waitingFor: 'input needed',
      entrypoint: 'cli',
      name: 'demo',
      cwd: '/projects/demo-app',
      procStart: 123456,
      statusUpdatedAt: 1_700_000_000_500,
      startedAt: 1_700_000_000_000,
      version: '9.9.9',
      messagingSocketPath: '/tmp/atalaya-test-socket',
    }),
  );
  const entry = readRegistryEntry(file);
  assert.ok(entry);
  assert.deepEqual(entry, {
    pid: 601,
    sessionId: SESSION_A,
    kind: 'interactive',
    status: 'shell',
    waitingFor: 'input needed',
    entrypoint: 'cli',
    name: 'demo',
    cwd: '/projects/demo-app',
    procStart: '123456',
    statusUpdatedAt: 1_700_000_000_500,
    startedAt: 1_700_000_000_000,
    version: '9.9.9',
  });
  assert.equal(normalizedStatus(entry.status), 'busy');
  assert.equal(normalizedStatus('idle'), 'idle');
  assert.equal(normalizedStatus(null), null);
});

test('readRegistryEntry returns null for bad names, bad JSON, bad ids and oversized files', async () => {
  const bad = async (name: string, content: string): Promise<string> => {
    const file = path.join(sessionsDir, name);
    await writeFile(file, content);
    return file;
  };
  assert.equal(readRegistryEntry(await bad('abc.json', JSON.stringify({ sessionId: SESSION_A }))), null);
  assert.equal(readRegistryEntry(await bad('602.json', '{ half')), null);
  assert.equal(readRegistryEntry(await bad('603.json', '[1,2]')), null);
  assert.equal(readRegistryEntry(await bad('604.json', JSON.stringify({ sessionId: 'nope' }))), null);
  assert.equal(readRegistryEntry(await bad('605.json', JSON.stringify({ sessionId: SESSION_A, pad: 'x'.repeat(70_000) }))), null);
  assert.equal(readRegistryEntry(path.join(sessionsDir, '606.json')), null);
});

test('readRegistryEntry takes the pid from the file name when the content has none', async () => {
  const file = path.join(sessionsDir, '607.json');
  await writeFile(file, JSON.stringify({ sessionId: SESSION_B }));
  assert.equal(readRegistryEntry(file)?.pid, 607);
});

test('readRegistry keeps only live sessions, newest per session, and never reads .key files', async () => {
  const dir = path.join(root, 'registry-full');
  await mkdir(dir);
  await fakeProc(701, '10');
  await fakeProc(702, '20');
  await writeFile(path.join(dir, '701.json'), JSON.stringify({ sessionId: SESSION_A, procStart: '10', startedAt: 100, name: 'old' }));
  await writeFile(path.join(dir, '702.json'), JSON.stringify({ sessionId: SESSION_A, procStart: '20', startedAt: 200, name: 'new' }));
  // Recycled pid: the recorded start does not match the real one.
  await writeFile(path.join(dir, '703.json'), JSON.stringify({ sessionId: SESSION_B, procStart: '30', startedAt: 300 }));
  await fakeProc(703, '31');
  // Process that is gone.
  await writeFile(path.join(dir, '704.json'), JSON.stringify({ sessionId: SESSION_B, startedAt: 400 }));
  await writeFile(path.join(dir, '701.key'), 'secret');
  const registry = readRegistry(dir, procDir);
  assert.deepEqual([...registry.keys()], [SESSION_A]);
  assert.equal(registry.get(SESSION_A)?.name, 'new');
});

test('readRegistry returns an empty map when the folder does not exist', () => {
  assert.equal(readRegistry(path.join(root, 'missing'), procDir).size, 0);
});

test('without /proc (macOS) a process is alive when the system says it exists', () => {
  assert.equal(aliveBySignal(process.pid), true);
  assert.equal(aliveBySignal(2_000_000_000), false);
  assert.equal(isProcessAlive(process.pid, null), true);
});
