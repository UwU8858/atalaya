// `atalaya` from a checkout runs the TypeScript in src/, never an older dist/ left by `npm run build` or `npm run check:pack`;
// installed from npm (no src/) it runs dist/.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

const repo = path.resolve(import.meta.dirname, '..');
const made: string[] = [];

/** A copy of bin/ with a fake CLI in each place, so the test can tell which one ran. */
function tree(places: readonly ('src' | 'dist')[]): string {
  const root = mkdtempSync(path.join(tmpdir(), 'atalaya-test-entry-'));
  made.push(root);
  cpSync(path.join(repo, 'bin'), path.join(root, 'bin'), { recursive: true });
  writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
  for (const place of places) {
    const file = place === 'src' ? path.join(root, 'src', 'cli.ts') : path.join(root, 'dist', 'src', 'cli.js');
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `export function main() { console.log('ran ${place}'); return 0; }\n`);
  }
  return root;
}
const run = (root: string): string => spawnSync(process.execPath, [path.join(root, 'bin', 'atalaya.js')], { encoding: 'utf8' }).stdout.trim();

after(() => {
  for (const root of made) rmSync(root, { recursive: true, force: true });
});

describe('which CLI the command runs', () => {
  it('a checkout with a stale dist/ runs src/ (the bug: it ran the old build)', () => {
    assert.equal(run(tree(['src', 'dist'])), 'ran src');
  });
  it('a checkout without dist/ runs src/', () => {
    assert.equal(run(tree(['src'])), 'ran src');
  });
  it('the installed package (only dist/) runs dist/', () => {
    assert.equal(run(tree(['dist'])), 'ran dist');
  });
});
