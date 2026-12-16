import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { TranscriptWatcher } from '../src/watcher/transcript-watcher.ts';

const roots: string[] = [];
const watchers: TranscriptWatcher[] = [];

async function makeRoot(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'atalaya-watch-'));
  roots.push(dir);
  return dir;
}

function makeWatcher(
  root: string,
  waitMs = 30,
  maxMs = 200,
): { watcher: TranscriptWatcher; changes: string[][]; folders: string[] } {
  const changes: string[][] = [];
  const folders: string[] = [];
  const watcher = new TranscriptWatcher({
    root,
    waitMs,
    maxMs,
    onChange: (paths) => changes.push([...paths].sort()),
    onNewFolder: (folder) => folders.push(folder),
  });
  watchers.push(watcher);
  return { watcher, changes, folders };
}

async function waitFor(condition: () => boolean, timeoutMs = 3000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for condition');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

after(async () => {
  for (const watcher of watchers) watcher.close();
  for (const dir of roots) await rm(dir, { recursive: true, force: true });
});

describe('TranscriptWatcher', () => {
  test('reports a changed .jsonl file once, after the wait', async () => {
    const root = await makeRoot();
    const { watcher, changes } = makeWatcher(root);
    watcher.watchFolders([root]);
    assert.equal(watcher.folders, 1);
    const file = path.join(root, 'session-a.jsonl');
    await writeFile(file, '{}\n');
    await writeFile(file, '{}\n{}\n');
    await waitFor(() => changes.length > 0);
    assert.deepEqual(changes[0], [file]);
  });

  test('ignores files that are not .jsonl', async () => {
    const root = await makeRoot();
    const { watcher, changes } = makeWatcher(root);
    watcher.watchFolders([root]);
    await writeFile(path.join(root, 'notes.txt'), 'hello');
    await sleep(150);
    assert.deepEqual(changes, []);
  });

  test('announces a new folder without an extension', async () => {
    const root = await makeRoot();
    const { watcher, folders } = makeWatcher(root);
    watcher.watchFolders([root]);
    await mkdir(path.join(root, 'subagents'));
    await waitFor(() => folders.length > 0);
    assert.deepEqual(folders, [path.join(root, 'subagents')]);
  });

  test('does not watch memory/ or tool-results/ folders', async () => {
    const root = await makeRoot();
    const memory = path.join(root, 'memory');
    await mkdir(memory);
    const { watcher, changes } = makeWatcher(root);
    watcher.watchFolders([memory, path.join(root, 'tool-results')]);
    assert.equal(watcher.folders, 0);
    await writeFile(path.join(memory, 'x.jsonl'), '{}\n');
    await sleep(120);
    assert.deepEqual(changes, []);
  });

  test('stops watching folders that are no longer listed', async () => {
    const root = await makeRoot();
    const other = path.join(root, 'other');
    await mkdir(other);
    const { watcher } = makeWatcher(root);
    watcher.watchFolders([root, other]);
    assert.equal(watcher.folders, 2);
    watcher.watchFolders([root]);
    assert.equal(watcher.folders, 1);
  });

  test('counts a failure when the folder cannot be watched', async () => {
    const root = await makeRoot();
    const { watcher } = makeWatcher(root);
    watcher.watchFolders([path.join(root, 'missing')]);
    assert.equal(watcher.folders, 0);
    assert.equal(watcher.failures, 1);
  });

  test('pause holds changes and resume delivers them', async () => {
    const root = await makeRoot();
    const { watcher, changes } = makeWatcher(root);
    watcher.watchFolders([root]);
    watcher.pause();
    const file = path.join(root, 'paused.jsonl');
    await writeFile(file, '{}\n');
    await sleep(150);
    assert.deepEqual(changes, []);
    watcher.resume();
    assert.deepEqual(changes, [[file]]);
  });

  test('flush delivers immediately and forget drops pending changes', async () => {
    const root = await makeRoot();
    const { watcher, changes } = makeWatcher(root, 5_000, 10_000);
    watcher.watchFolders([root]);
    const first = path.join(root, 'one.jsonl');
    await writeFile(first, '{}\n');
    await sleep(100);
    assert.deepEqual(changes, []);
    // The operating system may be slow to report the file (macOS runners): flush until it has.
    for (const until = Date.now() + 3_000; changes.length === 0 && Date.now() < until; ) {
      watcher.flush();
      await sleep(25);
    }
    assert.deepEqual(changes, [[first]]);
    await writeFile(path.join(root, 'two.jsonl'), '{}\n');
    await sleep(100);
    watcher.forget();
    watcher.flush();
    assert.equal(changes.length, 1);
  });

  test('maxMs bounds the delay when changes never stop', async () => {
    const root = await makeRoot();
    // waitMs is longer than the whole test would tolerate, so only maxMs can trigger the read.
    const { watcher, changes } = makeWatcher(root, 5_000, 120);
    watcher.watchFolders([root]);
    const file = path.join(root, 'busy.jsonl');
    const started = Date.now();
    while (changes.length === 0 && Date.now() - started < 2_000) {
      await writeFile(file, String(Date.now()));
      await sleep(20);
    }
    assert.ok(changes.length > 0);
    assert.ok(Date.now() - started < 1_500);
  });

  test('close stops everything', async () => {
    const root = await makeRoot();
    const { watcher, changes } = makeWatcher(root);
    watcher.watchFolders([root]);
    watcher.close();
    assert.equal(watcher.folders, 0);
    await writeFile(path.join(root, 'late.jsonl'), '{}\n');
    await sleep(120);
    assert.deepEqual(changes, []);
  });
});
