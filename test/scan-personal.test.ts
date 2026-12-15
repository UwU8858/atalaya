// The personal-data scan must fail on each kind of leak and pass on a clean folder.
// The leaks are built from pieces at run time, so this repository never contains them.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

const script = path.resolve(import.meta.dirname, '..', 'scripts', 'scan-personal.mjs');
const made: string[] = [];

function scan(files: Record<string, string>): { status: number | null; out: string } {
  const dir = mkdtempSync(path.join(tmpdir(), 'atalaya-scan-'));
  made.push(dir);
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), content);
  }
  const result = spawnSync(process.execPath, [script, '--root', dir], { encoding: 'utf8' });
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
    ['a private word', `// ${'van' + 'dor'} project`, 'private-word'],
    ['a private name', `const owner = '${'fal' + 'co'}';`, 'private-name'],
    ['a short private name', `user ${'sg' + 'c'}123`, 'private-name'],
    ['a real e-mail', `mail me: someone@gmail.com`, 'email'],
    ['a real-looking session id', 'id 3f9a1c2e-7b4d-4e8a-9c01-5d6e7f8a9b0c', 'session-id'],
    ['an API key', `const k = '${'sk-' + 'ant-'}a1B2c3D4e5F6g7H8';`, 'secret'],
    ['a private key block', `-----BEGIN RSA PRIVATE KEY-----`, 'secret'],
  ];
  for (const [name, content, rule] of cases) {
    it(`fails on ${name}`, () => {
      const result = scan({ 'x.ts': content });
      assert.equal(result.status, 1, result.out);
      assert.match(result.out, new RegExp(`\\[${rule}\\]`));
    });
  }

  it('fails on a private word in a file name', () => {
    const result = scan({ [`${'iz' + 'zi'}-notes.txt`]: 'clean\n' });
    assert.equal(result.status, 1, result.out);
  });

  it('allows the author name', () => {
    const result = scan({ LICENSE: `Copyright ${'Santi' + 'ago Guardado Cabral'}\n` });
    assert.equal(result.status, 0, result.out);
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
