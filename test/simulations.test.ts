// Many invented cases at once, from a fixed seed (so a failure can be run again). They are the quick version of the
// mass simulations a panel of testers ran against 0.2.1; each one states a rule that must hold for ANY input.
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { INVISIBLE_CLASS } from '../plugin/hooks/protocol.ts';
import { AllowedFolders } from '../src/actions/folders.ts';
import { classifyRequest } from '../src/hooks/classify.ts';
import { sanitizeChecked } from '../src/util/sanitize.ts';
import { LineReader } from '../src/util/line-reader.ts';
import { SID, tempDir } from './helpers/hooks.ts';
import { random } from './helpers/random.ts';

const classify = (toolName: string, toolInput: Record<string, unknown>) => classifyRequest({ sessionId: SID, toolName, toolInput, cwd: null, agentId: null });
const UNSEEN = new RegExp(`[\\u0000-\\u0008\\u000b-\\u001f\\u007f-\\u009f${INVISIBLE_CLASS}]`, 'u');
const INVISIBLES = ['\u2060', '\u00ad', '\u061c', '\u{e0041}', '\u180e', '\u3164', '\u200b', '\u202e', '\u2028', '\u2064', '\r'];

describe('simulations', () => {
  it('5,000 commands: whenever "Allow" is offered, what is shown is exactly what would run', () => {
    const r = random(2);
    const pieces = ['ls', ' ', '-rf', 'build', '\n', '\t', ...INVISIBLES, '\u00a0', '\ufe0f', 'a', '/', ';', 'echo hi', '|', 'sh', '   ', '…', '\u0301', 'а', 'token=abcdef12', 'x'.repeat(700)];
    let offered = 0;
    let refused = 0;
    for (let run = 0; run < 5_000; run++) {
      const command = r.several(pieces, 1, 14).join('');
      const c = classify('Bash', { command });
      assert.ok(c.detail === null || !UNSEEN.test(c.detail), `something invisible is shown: ${JSON.stringify(command)}`);
      if (!c.complete) {
        refused++;
        continue;
      }
      offered++;
      // A Windows line ending is shown as a line ending: nothing else may differ.
      assert.equal(c.detail, command.replace(/\r\n/g, '\n').trim(), JSON.stringify(command));
    }
    assert.ok(offered > 100 && refused > 1_000, `offered ${String(offered)}, refused ${String(refused)}`);
  });

  it('4,000 requests with fields of any name: whenever "Allow" is offered, every text of the request is in sight', () => {
    // The quick version of a tester's run of 20,000: a request that carried both `file_path` and `notebook_path` (or both
    // `new_string` and `new_source`) was shown with only the first of each pair, and "Allow" was still offered.
    const r = random(20261226);
    const names = ['file_path', 'notebook_path', 'content', 'new_string', 'new_source', 'old_string', 'command', 'url', 'query', 'edits', 'description', 'cell_id', 'edit_mode', 'run_in_background', 'timeout', 'replace_all', 'prompt'];
    const tools = ['Bash', 'Edit', 'Write', 'NotebookEdit', 'MultiEdit', 'WebFetch', 'WebSearch', 'Agent', 'mcp__crm__delete_rows', 'Glob'];
    const letters = 'abcdefghijklmnopqrstuvwxyz'.split('');
    const word = (): string => r.several(letters, 6, 14).join('');
    const value = (): unknown => {
      const kind = r.int(6);
      if (kind === 0) return `/${[word(), word()].join('/')}`;
      if (kind === 1) return r.int(2) === 0;
      if (kind === 2) return r.int(10_000);
      if (kind === 3) return null;
      if (kind === 4) return [{ old_string: word(), new_string: word(), [r.pick(names)]: word() }];
      return word();
    };
    const texts = (v: unknown, out: string[] = []): string[] => {
      if (typeof v === 'string') out.push(v);
      else if (Array.isArray(v)) for (const x of v as unknown[]) texts(x, out);
      else if (typeof v === 'object' && v !== null) for (const x of Object.values(v)) texts(x, out);
      return out;
    };
    let offered = 0;
    for (let run = 0; run < 4_000; run++) {
      const input: Record<string, unknown> = {};
      for (const name of r.several(names, 1, 6)) input[name] = value();
      const tool = r.pick(tools);
      const c = classify(tool, input);
      if (!c.complete || c.kind !== 'permission') continue;
      offered++;
      for (const text of texts(input)) assert.ok((c.detail ?? '').includes(text), `${tool} hides ${JSON.stringify(text)} of ${JSON.stringify(input)}: ${JSON.stringify(c.detail)}`);
    }
    assert.ok(offered > 500, `offered ${String(offered)}`);
  });

  it('3,000 invented passwords in 24 everyday shapes: none stays in sight, and "Allow" is not offered', () => {
    // The quick version of a tester's run of 6,000 (822 stayed in sight then, all of three shapes: `sshpass -p`,
    // `docker login -p` and an address with no user).
    const r = random(7);
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'.split('');
    const shapes: ((s: string) => string)[] = [
      (s) => ['sk', 'ant', 'api03', s + s].join('-'),
      (s) => ['ghp', (s + s + s).replace(/[^A-Za-z0-9]/g, '')].join('_').slice(0, 40),
      (s) => `password=${s}`,
      (s) => `PGPASSWORD=${s} psql`,
      (s) => `postgres://admin:${s}@db.example.test/x`,
      (s) => `curl -H "Authorization: Bearer ${s}" https://example.test`,
      (s) => `curl -u admin:${s} https://example.test`,
      (s) => `tool --password ${s}`,
      (s) => `mysql -u root -p${s} db`,
      (s) => `{"password": "${s}"}`,
      (s) => `export API_TOKEN=${s}`,
      (s) => `SECRET_KEY='${s}' ./run`,
      (s) => `sshpass -p ${s} ssh host`,
      (s) => `docker login -u me -p ${s}`,
      (s) => `curl -H "X-API-Key: ${s}" https://example.test`,
      (s) => `pwd: ${s}`,
      (s) => `contraseña=${s}`,
      (s) => `redis://:${s}@cache.example.test:6379`,
      (s) => `https://user:${s}@example.test/repo.git`,
      (s) => `redis-cli -a ${s} ping`,
      (s) => `aws configure set aws_secret_access_key ${s}`,
      (s) => `npm config set //registry.example.test/:_authToken ${s}`,
      (s) => `MYSQL_PWD=${s} mysqldump x`,
      (s) => `tool --api-key ${s}`,
    ];
    const prefixes = ['', 'echo hi && ', 'cd /srv; ', 'FOO=1 ', 'env '];
    for (let run = 0; run < 3_000; run++) {
      const secret = r.several(alphabet, 12, 30).join('');
      const command = `${r.pick(prefixes)}${r.pick(shapes)(secret)}`;
      const c = classify('Bash', { command });
      assert.ok(!(c.detail ?? '').includes(secret) && !c.summary.includes(secret), `in sight: ${command} => ${String(c.detail)}`);
      assert.equal(c.complete, false, command);
    }
  });

  it('3,000 requests of any shape: classifying never throws and always gives text', () => {
    const r = random(3);
    const tools = ['Bash', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'WebFetch', 'WebSearch', 'Agent', 'mcp__a__b', 'mcp__', 'AskUserQuestion', 'ExitPlanMode', 'Zzz', '__proto__'];
    const keys = ['command', 'file_path', 'content', 'new_string', 'old_string', 'edits', 'questions', 'plan', 'url', 'query', 'options', 'label', 'question', 'multiSelect', '__proto__'];
    const value = (depth: number): unknown => {
      const kind = r.int(depth > 2 ? 6 : 9);
      if (kind === 0) return null;
      if (kind === 1) return r.int(1000) - 500;
      if (kind === 2) return r.int(2) === 0;
      if (kind === 3) return r.several(['a', ' ', '\n', ...INVISIBLES, 'token=abcdef123', '{', '"', '😀', 'x'.repeat(300)], 0, 12).join('');
      if (kind === 4) return '';
      if (kind === 5) return undefined;
      if (kind === 6) return Array.from({ length: r.int(5) }, () => value(depth + 1));
      return Object.fromEntries(Array.from({ length: r.int(5) }, () => [r.pick(keys), value(depth + 1)]));
    };
    for (let run = 0; run < 3_000; run++) {
      const input = Object.fromEntries(Array.from({ length: r.int(6) }, () => [r.pick(keys), value(0)]));
      const c = classify(r.pick(tools), input);
      assert.equal(typeof c.summary, 'string');
      assert.equal(typeof c.title, 'string');
      assert.ok(c.detail === null || !UNSEEN.test(c.detail));
      for (const question of c.questions ?? []) {
        assert.ok(!UNSEEN.test(question.question));
        assert.ok(question.options.length <= 12);
      }
    }
  });

  it('2,000 texts: what is shown never holds a character nobody can see, never passes the maximum, and says when it differs', () => {
    const r = random(4);
    const pieces = ['plain', ' ', '\n', '\t', ...INVISIBLES, '\u0007', '\u009b', 'é', '😀', 'password=hunter22', 'word '.repeat(30)];
    for (let run = 0; run < 2_000; run++) {
      const text = r.several(pieces, 0, 20).join('');
      const max = 5 + r.int(200);
      const oneLine = r.int(2) === 0;
      const shown = sanitizeChecked(text, max, oneLine);
      if (shown.text === null) continue;
      assert.ok(!UNSEEN.test(shown.text), JSON.stringify(text));
      assert.ok(shown.text.length <= max, JSON.stringify(text));
      if (!shown.altered && !oneLine) assert.equal(shown.text, text.replace(/\r\n/g, '\n').trim(), JSON.stringify(text));
      if (shown.cut) assert.equal(shown.altered, true);
    }
  });

  it('300 files written in pieces of any size: the reader gives every line once, in order', () => {
    const r = random(7);
    const dir = tempDir('sim-lines');
    const alphabet = ['a', 'b', 'é', '😀', '{', ' '];
    for (let run = 0; run < 300; run++) {
      const lines = Array.from({ length: r.int(20) }, () => r.several(alphabet, 1, 40).join('')).filter((l) => l.trim() !== '');
      const data = Buffer.from(lines.map((l) => `${l}\n`).join(''));
      const file = path.join(dir, `f${String(run)}`);
      writeFileSync(file, '');
      const reader = new LineReader(file, { chunkBytes: 200 + r.int(200) });
      const got: string[] = [];
      const drain = (): void => {
        for (let guard = 0; guard < 1_000; guard++) {
          const batch = reader.read();
          got.push(...batch.lines);
          if (!batch.more) return;
        }
      };
      let at = 0;
      while (at < data.length) {
        const step = 1 + r.int(60);
        appendFileSync(file, data.subarray(at, at + step));
        at += step;
        drain();
      }
      assert.deepEqual(got, lines);
    }
  });

  it('500 files with lines that are too long: those are skipped and every short neighbour is kept', () => {
    const r = random(8);
    const dir = tempDir('sim-long');
    for (let run = 0; run < 500; run++) {
      const lengths = Array.from({ length: r.int(12) }, () => (r.int(4) === 0 ? 101 + r.int(150) : 1 + r.int(60)));
      const lines = lengths.map((n, k) => String.fromCharCode(65 + k).repeat(n));
      const file = path.join(dir, `g${String(run)}`);
      writeFileSync(file, lines.map((l) => `${l}\n`).join(''));
      const reader = new LineReader(file, { chunkBytes: 100 });
      const got: string[] = [];
      for (let guard = 0; guard < 500; guard++) {
        const batch = reader.read();
        got.push(...batch.lines);
        if (!batch.more) break;
      }
      assert.deepEqual(got, lines.filter((l) => l.length < 100), JSON.stringify(lengths));
    }
  });

  it('3,000 sub-folders of any shape: none resolves outside the allowed folder', () => {
    const r = random(9);
    const tree = realpathSync(tempDir('sim-folders'));
    const home = path.join(tree, 'home');
    const root = path.join(tree, 'root');
    mkdirSync(home);
    mkdirSync(path.join(root, 'a', 'b'), { recursive: true });
    mkdirSync(path.join(root, '..x'));
    symlinkSync(tree, path.join(root, 'out'));
    symlinkSync(home, path.join(root, 'h'));
    const folders = new AllowedFolders([root], home);
    const id = folders.list()[0]?.id;
    const parts = ['a', 'b', '..', '.', 'out', 'h', '..x', '', ' ', '~', '/', '\\', '%2e', '...'];
    let inside = 0;
    for (let run = 0; run < 3_000; run++) {
      const hit = folders.resolve(id, r.several(parts, 0, 8).join('/'));
      if (!hit.ok) continue;
      inside++;
      assert.ok(hit.cwd === root || hit.cwd.startsWith(`${root}${path.sep}`), hit.cwd);
    }
    assert.ok(inside > 50, `only ${String(inside)} resolved: the test would prove nothing`);
  });
});
