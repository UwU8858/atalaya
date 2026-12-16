// What the page is told about a terminal whose Node is too old: the notes in run/ are read bounded and cleaned.
import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, utimesSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { HookNotices } from '../src/hooks/notices.ts';
import type { NodeNotice } from '../src/shared/api.ts';
import { tempDir } from './helpers/hooks.ts';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

function setup(): { dir: string; notices: HookNotices; published: (readonly NodeNotice[])[] } {
  const dir = path.join(tempDir('notices'), 'run');
  mkdirSync(dir, { recursive: true });
  const published: (readonly NodeNotice[])[] = [];
  const notices = new HookNotices({ runDir: dir, publish: (list) => published.push(list) });
  return { dir, notices, published };
}

describe('hook notices', () => {
  it('reads the notes, publishes only when something changed, and has nothing for an empty or missing folder', () => {
    const { dir, notices, published } = setup();
    notices.scan();
    assert.deepEqual(published, []);
    writeFileSync(path.join(dir, `needs-node.${B}`), '20.1.0\n');
    writeFileSync(path.join(dir, `needs-node.${A}`), 'none\n');
    notices.scan();
    notices.scan();
    assert.equal(published.length, 1);
    assert.deepEqual(notices.list(), [{ id: A, reason: 'node', node: null }, { id: B, reason: 'node', node: '20.1.0' }]);
    new HookNotices({ runDir: path.join(dir, 'missing'), publish: () => { throw new Error('nothing to say'); } }).scan();
  });

  it('ignores a bad name, a text that is not a version, a big file and a link; never shows hostile text', () => {
    const { dir, notices } = setup();
    writeFileSync(path.join(dir, 'needs-node.../../x'.replace(/\//g, '_')), '20.0.0');
    writeFileSync(path.join(dir, `needs-node.${A}`), '<script>alert(1)</script>');
    writeFileSync(path.join(dir, `needs-node.${B}`), 'x'.repeat(500));
    writeFileSync(path.join(dir, 'other'), '20');
    symlinkSync('/etc/hostname', path.join(dir, 'needs-node.cafe'));
    notices.scan();
    assert.deepEqual(notices.list(), [{ id: A, reason: 'node', node: null }]);
  });

  it('forgets (and removes) a note that is more than a day old', () => {
    const { dir, notices } = setup();
    const file = path.join(dir, `needs-node.${A}`);
    writeFileSync(file, '20.0.0');
    const old = new Date(Date.now() - 2 * 86_400_000);
    utimesSync(file, old, old);
    notices.scan();
    assert.deepEqual(notices.list(), []);
    assert.equal(existsSync(file), false);
  });
});
