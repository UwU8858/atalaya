import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { GitInfoCache, readGitInfo } from '../src/watcher/git-info.ts';

const COMMIT = 'abcdef0123456789abcdef0123456789abcdef01';

let root = '';

before(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'atalaya-test-git-'));
});

after(async () => {
  await rm(root, { recursive: true, force: true });
});

test('readGitInfo reads project and branch of a normal repository, also from a subfolder', async () => {
  const repo = path.join(root, 'demo-app');
  await mkdir(path.join(repo, '.git'), { recursive: true });
  await mkdir(path.join(repo, 'src', 'deep'), { recursive: true });
  await writeFile(path.join(repo, '.git', 'HEAD'), 'ref: refs/heads/feature/login\n');
  assert.deepEqual(readGitInfo(repo), { project: 'demo-app', branch: 'feature/login', isolatedWorktree: false });
  assert.deepEqual(readGitInfo(path.join(repo, 'src', 'deep')), { project: 'demo-app', branch: 'feature/login', isolatedWorktree: false });
});

test('readGitInfo shows the first 7 characters of a detached HEAD', async () => {
  const repo = path.join(root, 'detached-app');
  await mkdir(path.join(repo, '.git'), { recursive: true });
  await writeFile(path.join(repo, '.git', 'HEAD'), `${COMMIT}\n`);
  assert.equal(readGitInfo(repo).branch, 'abcdef0');
});

test('readGitInfo returns a null branch when HEAD is missing or unreadable', async () => {
  const repo = path.join(root, 'no-head-app');
  await mkdir(path.join(repo, '.git'), { recursive: true });
  assert.deepEqual(readGitInfo(repo), { project: 'no-head-app', branch: null, isolatedWorktree: false });
  await writeFile(path.join(repo, '.git', 'HEAD'), 'garbage');
  assert.equal(readGitInfo(repo).branch, null);
});

test('readGitInfo names a linked worktree after its main repository', async () => {
  const main = path.join(root, 'main-app');
  const gitdir = path.join(main, '.git', 'worktrees', 'topic');
  await mkdir(gitdir, { recursive: true });
  await writeFile(path.join(gitdir, 'HEAD'), 'ref: refs/heads/topic\n');
  await writeFile(path.join(gitdir, 'commondir'), '../..\n');
  const linked = path.join(root, 'linked-copy');
  await mkdir(linked);
  await writeFile(path.join(linked, '.git'), `gitdir: ${gitdir}\n`);
  assert.deepEqual(readGitInfo(linked), { project: 'main-app', branch: 'topic', isolatedWorktree: false });
});

test('readGitInfo flags an isolated copy under .claude/worktrees and names the repository', async () => {
  const repo = path.join(root, 'bg-app');
  const gitdir = path.join(repo, '.git', 'worktrees', 'job1');
  const copy = path.join(repo, '.claude', 'worktrees', 'job1');
  await mkdir(gitdir, { recursive: true });
  await mkdir(copy, { recursive: true });
  await writeFile(path.join(gitdir, 'HEAD'), 'ref: refs/heads/job1\n');
  await writeFile(path.join(gitdir, 'commondir'), '../..\n');
  await writeFile(path.join(copy, '.git'), `gitdir: ${gitdir}\n`);
  assert.deepEqual(readGitInfo(copy), { project: 'bg-app', branch: 'job1', isolatedWorktree: true });
});

test('readGitInfo without git uses the folder name and never throws', async () => {
  const plain = path.join(root, 'plain-folder');
  await mkdir(plain);
  const info = readGitInfo(plain);
  assert.equal(info.branch, null);
  assert.equal(readGitInfo('/projects/does-not-exist/demo').project !== null, true);
});

test('GitInfoCache returns null info for null or relative paths', () => {
  const cache = new GitInfoCache();
  const empty = { project: null, branch: null, isolatedWorktree: false };
  assert.deepEqual(cache.read(null), empty);
  assert.deepEqual(cache.read('relative/path'), empty);
});

test('GitInfoCache keeps a result for one minute and then reads again', async () => {
  const repo = path.join(root, 'cached-app');
  await mkdir(path.join(repo, '.git'), { recursive: true });
  const head = path.join(repo, '.git', 'HEAD');
  await writeFile(head, 'ref: refs/heads/one\n');
  let now = 1_000;
  const cache = new GitInfoCache(() => now);
  assert.equal(cache.read(repo).branch, 'one');
  await writeFile(head, 'ref: refs/heads/two\n');
  now += 59_000;
  assert.equal(cache.read(repo).branch, 'one');
  now += 2_000;
  assert.equal(cache.read(repo).branch, 'two');
});
