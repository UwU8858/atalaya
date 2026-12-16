// The command explains itself on a computer it cannot run on (Windows, an old Node) instead of crashing.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';

const bin = path.resolve(import.meta.dirname, '..', 'bin');
const { unsupportedReason } = (await import(pathToFileURL(path.join(bin, 'guard.js')).href)) as { unsupportedReason: (platform: string, node: string) => string | null };

describe('the start guard', () => {
  it('Windows: says it is not supported and to use WSL', () => {
    assert.match(unsupportedReason('win32', '24.11.0') ?? '', /Windows.*WSL/);
  });
  it('an old Node: says which one is needed', () => {
    assert.match(unsupportedReason('linux', '22.11.0') ?? '', /Node 24\.11 or newer.*Node 22\.11\.0/);
    assert.match(unsupportedReason('darwin', '20.0.0') ?? '', /Node 24\.11/);
    assert.match(unsupportedReason('linux', '24.10.0') ?? '', /Node 24\.11 or newer.*Node 24\.10\.0/, 'the lowest Node that CI runs is the lowest promised');
  });
  it('Linux and macOS on Node 24 or newer: no objection', () => {
    for (const [platform, node] of [['linux', '24.11.0'], ['darwin', '24.11.1'], ['linux', '26.0.0'], ['linux', '100.1.0']]) assert.equal(unsupportedReason(platform ?? '', node ?? ''), null);
  });
  it('the command itself still starts here (help exits 0)', () => {
    const result = spawnSync(process.execPath, [path.join(bin, 'atalaya.js'), '--help'], { encoding: 'utf8' });
    assert.equal(result.status, 0);
    assert.match(result.stdout, /atalaya/i);
  });
});
