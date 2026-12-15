// The personal-data scan must fail on each kind of leak and pass on a clean folder.
// The real private words are not in this repository at all (only their hashes are, in scripts/private-words.json), so the
// tests use INVENTED words: "zorblax" (a prefix: zorblaxes, zorblax-notes) and "quuxify" (a whole word only), with the
// hashes written below. The scan is run with `--words` pointing at a list made from them.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

const script = path.resolve(import.meta.dirname, '..', 'scripts', 'scan-personal.mjs');
const made: string[] = [];
const sha = (word: string): string => createHash('sha256').update(word).digest('hex');
const TEST_WORDS = JSON.stringify({
  words: [
    { rule: 'private-word', match: 'prefix', length: 7, sha256: sha('zorblax') },
    { rule: 'private-name', match: 'word', sha256: sha('quuxify') },
    { rule: 'private-name', match: 'prefix', length: 5, notNext: 'n', sha256: sha('plumb') },
  ],
});

function scan(files: Record<string, string>): { status: number | null; out: string } {
  const dir = mkdtempSync(path.join(tmpdir(), 'atalaya-scan-'));
  made.push(dir);
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), content);
  }
  const words = path.join(dir, '..', `${path.basename(dir)}-words.json`);
  writeFileSync(words, TEST_WORDS);
  made.push(words);
  const result = spawnSync(process.execPath, [script, '--root', dir, '--words', words], { encoding: 'utf8' });
  return { status: result.status, out: result.stdout + result.stderr };
}

after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

describe('scan-personal', () => {
  it('passes on a clean folder', () => {
    const result = scan({
      'a.ts': "const mail = 'dev@example.com'; const p = '/projects/demo-app';\n// unambiguous\n",
      'b.md': 'Hello 11111111-1111-4111-8111-111111111111\n',
    });
    assert.equal(result.status, 0, result.out);
  });

  const cases: [string, string, string][] = [
    ['a home path', `const p = '/home/someone/work';`, 'home-path'],
    ['a Windows user path', `const p = 'C:\\\\Users\\\\someone';`, 'home-path'],
    ['a private word (and the start of a longer one)', '// the Zorblaxes project', 'private-word'],
    ['a private name', "const owner = 'quuxify';", 'private-name'],
    ['a private name followed by digits', 'user quuxify123', 'private-name'],
    ['a private prefix', 'const plumber = 1;', 'private-name'],
    ['a real e-mail', `mail me: someone@gmail.com`, 'email'],
    ['a real-looking session id', 'id 3f9a1c2e-7b4d-4e8a-9c01-5d6e7f8a9b0c', 'session-id'],
    ['an API key', `const k = '${'sk-' + 'ant-'}a1B2c3D4e5F6g7H8';`, 'secret'],
    ['a private key block', `-----BEGIN RSA PRIVATE KEY-----`, 'secret'], // gitleaks:allow
  ];
  for (const [name, content, rule] of cases) {
    it(`fails on ${name}`, () => {
      const result = scan({ 'x.ts': content });
      assert.equal(result.status, 1, result.out);
      assert.match(result.out, new RegExp(`\\[${rule}\\]`));
    });
  }

  it('fails on a private word in a file name', () => {
    const result = scan({ 'zorblax-notes.txt': 'clean\n' });
    assert.equal(result.status, 1, result.out);
  });

  it('a word that only starts like a whole-word entry, or hits the excluded next letter, is fine', () => {
    const result = scan({ 'a.ts': '// quuxifying plumbnut zorbla\n' });
    assert.equal(result.status, 0, result.out);
  });

  it('is case-insensitive', () => {
    assert.equal(scan({ 'a.ts': '// QuuxIfy' }).status, 1);
  });

  it('never prints the private word it found', () => {
    const result = scan({ 'a.ts': '// zorblax here\n' });
    assert.equal(result.status, 1);
    assert.doesNotMatch(result.out, /zorblax/i);
  });

  it('allows the author name', () => {
    const result = scan({ LICENSE: `Copyright ${'Santi' + 'ago Guardado Cabral'}\n` });
    assert.equal(result.status, 0, result.out);
  });

  it('the real list holds only hashes, never a word', () => {
    const list = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '..', 'scripts', 'private-words.json'), 'utf8')) as { words: { sha256: string }[] };
    assert.ok(list.words.length >= 5);
    for (const w of list.words) assert.match(w.sha256, /^[0-9a-f]{64}$/);
  });

  describe('the per-line exception', () => {
    const header = '-----BEGIN RSA PRIVATE KEY-----';
    it('exempts only the named rule on that line', () => {
      const result = scan({ 'x.ts': `const h = '${header}'; // scan-personal-allow: secret (invented header for a test)\n` });
      assert.equal(result.status, 0, result.out);
    });
    it('does not exempt other lines', () => {
      const result = scan({ 'x.ts': `const a = '${header}'; // scan-personal-allow: secret (invented header for a test)\nconst b = '${header}';\n` });
      assert.equal(result.status, 1, result.out);
      assert.match(result.out, /x\.ts:2: \[secret\]/);
    });
    it('does not exempt a different rule on the same line', () => {
      const result = scan({ 'x.ts': `const h = '${header}'; // someone@gmail.com scan-personal-allow: secret (invented header)\n` });
      assert.equal(result.status, 1, result.out);
      assert.match(result.out, /\[email\]/);
      assert.doesNotMatch(result.out, /\[secret\]/);
    });
    it('is worthless without a reason', () => {
      for (const tail of ['// scan-personal-allow: secret', '// scan-personal-allow: secret ()', '// scan-personal-allow: secret (  )']) {
        const result = scan({ 'x.ts': `const h = '${header}'; ${tail}\n` });
        assert.equal(result.status, 1, `${tail}: ${result.out}`);
      }
    });
  });
});
