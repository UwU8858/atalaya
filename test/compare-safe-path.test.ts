// Paths that come out of the plugin's files are requests, not facts: each one must stay inside its folder.
import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { isPlainRelative, resolveInside } from '../src/compare/safe-path.ts';
import { put } from './helpers/compare.ts';
import { tempDir } from './helpers/hooks.ts';

describe('isPlainRelative', () => {
  it('accepts plain relative paths', () => {
    for (const ok of ['a', 'a/b.html', 'artifacts/clean-ui/1/index.html', 'x_y~z.png']) assert.equal(isPlainRelative(ok), true, ok);
  });
  it('rejects absolute paths, parent parts, home, odd characters and non-strings', () => {
    const bad = ['/etc/passwd', '../x', 'a/../b', 'a/..', '..', '.', './a', 'a/./b', 'a//b', 'a/', '~/x', '~', 'a\\b', 'a%2e%2e/b', 'a b', 'a\0b', 'C:\\x', '', 'a?b', 'a#b', 'a;b'];
    for (const value of bad) assert.equal(isPlainRelative(value), false, JSON.stringify(value));
    for (const value of [null, undefined, 3, {}, ['a']]) assert.equal(isPlainRelative(value), false);
    assert.equal(isPlainRelative('a/'.repeat(300)), false);
  });
});

describe('resolveInside', () => {
  it('finds a plain file and a folder', () => {
    const root = tempDir('safe');
    put(root, 'a/b.txt', 'x');
    assert.ok(resolveInside(root, 'a/b.txt')?.endsWith(path.join('a', 'b.txt')));
    assert.ok(resolveInside(root, 'a') !== null);
  });
  it('returns null for a file that does not exist', () => {
    assert.equal(resolveInside(tempDir('safe'), 'nope.txt'), null);
    assert.equal(resolveInside('/definitely/not/here', 'x'), null);
  });
  it('refuses a symbolic link to a file outside, to a file inside, and to a folder', () => {
    const root = tempDir('safe');
    const outside = tempDir('outside');
    writeFileSync(path.join(outside, 'secret.txt'), 'secret');
    put(root, 'real/ok.txt', 'ok');
    symlinkSync(path.join(outside, 'secret.txt'), path.join(root, 'leak.txt'));
    symlinkSync(path.join(root, 'real', 'ok.txt'), path.join(root, 'inside.txt'));
    symlinkSync(outside, path.join(root, 'dir-link'));
    mkdirSync(path.join(root, 'real', 'sub'));
    symlinkSync(outside, path.join(root, 'real', 'sub', 'deep-link'));
    for (const rel of ['leak.txt', 'inside.txt', 'dir-link/secret.txt', 'dir-link', 'real/sub/deep-link/secret.txt']) assert.equal(resolveInside(root, rel), null, rel);
  });
  it('does not follow the lexical form out of the folder', () => {
    const root = tempDir('safe');
    assert.equal(resolveInside(root, '../etc/passwd'), null);
    assert.equal(resolveInside(root, '/etc/passwd'), null);
  });
});
