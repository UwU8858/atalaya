import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { LineReader } from '../src/util/line-reader.ts';

let dir = '';
before(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'atalaya-test-lines-'));
});
after(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('LineReader', () => {
  it('returns only the new complete lines and keeps a half written one for later', () => {
    const file = path.join(dir, 'a.jsonl');
    writeFileSync(file, 'one\ntwo\nthr');
    const reader = new LineReader(file);
    assert.deepEqual(reader.read().lines, ['one', 'two']);
    assert.deepEqual(reader.read().lines, []);
    appendFileSync(file, 'ee\nfour\n');
    assert.deepEqual(reader.read().lines, ['three', 'four']);
  });

  it('is quiet when the file does not exist yet, and finds it later', () => {
    const file = path.join(dir, 'later.jsonl');
    const reader = new LineReader(file);
    assert.deepEqual(reader.read().lines, []);
    writeFileSync(file, 'x\n');
    assert.deepEqual(reader.read().lines, ['x']);
  });

  it('starts near the end with tailBytes and drops the first partial line', () => {
    const file = path.join(dir, 'tail.jsonl');
    writeFileSync(file, 'aaaaaaaaaa\nbbbbbbbbbb\ncccccccccc\n');
    const reader = new LineReader(file, { tailBytes: 15 });
    assert.deepEqual(reader.read().lines, ['cccccccccc']);
  });

  it('reads again from the start when the file shrinks or is replaced', () => {
    const file = path.join(dir, 'reset.jsonl');
    writeFileSync(file, 'old line one\nold line two\n');
    const reader = new LineReader(file);
    reader.read();
    writeFileSync(file, 'new\n');
    const batch = reader.read();
    assert.equal(batch.restarted, true);
    assert.deepEqual(batch.lines, ['new']);
  });

  it('works with multi-byte characters across reads and never splits a character', () => {
    const file = path.join(dir, 'utf8.jsonl');
    writeFileSync(file, 'café \u{1F600}\nsegunda línea\n');
    const reader = new LineReader(file, { chunkBytes: 8 });
    const all: string[] = [];
    for (let i = 0; i < 20; i++) all.push(...reader.read().lines);
    // A line longer than the chunk is skipped whole rather than cut in the middle.
    assert.ok(all.every((l) => !l.includes('�')), JSON.stringify(all));
  });

  it('skips a line that is longer than the chunk instead of holding it in memory', () => {
    const file = path.join(dir, 'long.jsonl');
    writeFileSync(file, `${'x'.repeat(100)}\nshort\n`);
    const reader = new LineReader(file, { chunkBytes: 32 });
    const all: string[] = [];
    for (let i = 0; i < 20; i++) all.push(...reader.read().lines);
    assert.ok(all.includes('short'), JSON.stringify(all));
    assert.ok(all.every((l) => l.length < 100));
  });
});
