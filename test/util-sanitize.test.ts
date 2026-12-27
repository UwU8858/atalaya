import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { maskSecrets, sanitize, sanitizeChecked } from '../src/util/sanitize.ts';

// Fake secrets are built at runtime from pieces so the repository holds no key-looking literals.
const fakeAnthropicKey = 'sk-' + 'ant-' + 'x'.repeat(20);
const fakeOpenAiKey = 'sk-' + 'A'.repeat(24);
const fakeGithubToken = 'gh' + 'p_' + 'b'.repeat(24);
const fakeAwsKey = 'AK' + 'IA' + 'Q'.repeat(16);
const fakeJwt = ['ey' + 'J' + 'a'.repeat(12), 'b'.repeat(12), 'c'.repeat(12)].join('.');

describe('maskSecrets', () => {
  test('hides common key shapes', () => {
    for (const secret of [fakeAnthropicKey, fakeOpenAiKey, fakeGithubToken, fakeAwsKey, fakeJwt]) {
      const out = maskSecrets(`before ${secret} after`);
      assert.equal(out, 'before [hidden] after');
    }
  });

  test('keeps the prefix of "Bearer" and "password=" patterns', () => {
    assert.equal(maskSecrets('Authorization: Bearer ' + 'z'.repeat(20)), 'Authorization: Bearer [hidden]');
    assert.equal(maskSecrets('password=' + 'hunter22'), 'password=[hidden]');
    // The opening quote is swallowed with the value; a closing quote may remain.
    assert.equal(maskSecrets('API_KEY: ' + 'abcdef123'), 'API_KEY: [hidden]');
  });

  test('hides a whole private key block, even without its END line', () => {
    const begin = '-----BEGIN ' + 'RSA PRIVATE KEY-----';
    assert.equal(maskSecrets(`${begin}\nabc\ndef`), '[hidden]');
    assert.equal(maskSecrets(`x ${begin}\nabc\n-----END RSA PRIVATE KEY----- y`), 'x [hidden] y');
  });

  test('leaves ordinary text alone', () => {
    const text = 'Please run the tests in /projects/demo-app and check the token count.';
    assert.equal(maskSecrets(text), text);
  });
});

describe('maskSecrets: the shapes people really paste', () => {
  // Invented values, built from pieces so that no line of this file looks like a key.
  const value = 'hunter2' + 'hunter2';
  const cases: readonly (readonly [string, string])[] = [
    [`DB_PASSWORD=${value}`, 'DB_PASSWORD=[hidden]'],
    [`PGPASSWORD=${value} psql`, 'PGPASSWORD=[hidden] psql'],
    ['GITHUB_' + 'TOKEN=' + 'abcdef1234567890' + 'abcdef', 'GITHUB_TOKEN=[hidden]'],
    ['AWS_SECRET_ACCESS_' + 'KEY=' + 'wJalrXUtnFEMI' + 'K7MDENGbPxRfiCYEXAMPLE', 'AWS_SECRET_ACCESS_KEY=[hidden]'],
    ['client_' + 'secret=' + 'abcdef' + '123456', 'client_secret=[hidden]'],
    [`DB_PASS=${value}`, 'DB_PASS=[hidden]'],
    [`{"password": "${value}"}`, '{"password": [hidden]}'],
    [`password = "two words here"`, 'password = [hidden]'],
    [`postgres://admin:${value}@db.example.com/app`, 'postgres://admin:[hidden]@db.example.com/app'],
    [`curl -u admin:${value} https://example.com`, 'curl -u admin:[hidden] https://example.com'],
    [`mysql -p${value} shop`, 'mysql -p[hidden] shop'],
    [`tool --password ${value}`, 'tool --password [hidden]'],
    [`tool --api-key ${value}`, 'tool --api-key [hidden]'],
    ['Authorization: Basic ' + 'YWRtaW46aHVudGVy' + 'Mmh1bnRlcjI=', 'Authorization: Basic [hidden]'],
    ['S' + 'G.' + 'a'.repeat(22) + '.' + 'b'.repeat(43), '[hidden]'],
    ['r' + 'e_' + 'AbCdEfGh_123456789' + 'abcdefghijklmn', '[hidden]'],
    ['np' + 'm_' + 'a1'.repeat(18), '[hidden]'],
    ['glp' + 'at-' + 'abcdefghij' + '1234567890', '[hidden]'],
  ];
  for (const [text, expected] of cases) {
    test(`hides the value of: ${expected}`, () => {
      assert.equal(maskSecrets(text), expected);
    });
  }

  test('leaves alone what only looks a little like one', () => {
    for (const text of [
      'max_tokens=100000',
      'git commit -m "fix: tokens"',
      'mysql -u root -p shop',
      'see http://example.com:8080/path',
      'curl -u admin https://example.com',
      'npm run build -- --pass-through abc',
      'git push --force-with-lease',
      'the secret: is that it works',
    ]) {
      assert.equal(maskSecrets(text), text);
    }
  });

  test('stays fast on text built to make a pattern go back and forth', () => {
    for (const unit of ['eyJ-', 'sk-ant-', 'token=', 'Bearer ', '-----BEGIN ' + 'PRIVATE KEY-----', 'a_', 'a://', 'SG.', '-u ', '--a-', 'mysql ', 'A_', 're_a', 'Authorization ', 'a.a-', ' ']) {
      const text = unit.repeat(Math.ceil(200_000 / unit.length));
      const started = performance.now();
      maskSecrets(text);
      sanitize(text, 2_000);
      const took = performance.now() - started;
      // Before the fix "eyJ-" took 34 s for half of this; the limit is loose so a busy machine does not trip it.
      assert.ok(took < 2_000, `${JSON.stringify(unit)} took ${String(Math.round(took))} ms`);
    }
  });
});

describe('sanitize', () => {
  test('returns null for non-strings and for empty results', () => {
    assert.equal(sanitize(42, 10), null);
    assert.equal(sanitize(undefined, 10), null);
    assert.equal(sanitize('   \u200b\u0001  ', 10), null);
  });

  test('removes control and invisible characters but keeps tabs and newlines', () => {
    const out = sanitize('a\u0000b\u007fc\u200bd\u202ee\ufefff\tg\nh', 100);
    assert.equal(out, 'abcdef\tg\nh');
  });

  test('removes every character nobody can see, and says so', () => {
    // Soft hyphen, Arabic letter mark, Mongolian vowel separator, word joiner, invisible plus, Hangul filler, line separator
    // and two "tag" characters (the ones used to hide instructions from the eye).
    for (const code of [0xad, 0x61c, 0x180e, 0x2060, 0x2064, 0x3164, 0x115f, 0xffa0, 0x2028, 0x2029, 0x34f, 0xe0001, 0xe0041, 0xe007f, 0xe0100]) {
      const shown = sanitizeChecked(`cat data${String.fromCodePoint(code)}.txt`, 100);
      assert.equal(shown.text, 'cat data.txt', `U+${code.toString(16)}`);
      assert.equal(shown.altered, true, `U+${code.toString(16)}`);
    }
    assert.deepEqual(sanitizeChecked('plain text, nothing odd', 100), { text: 'plain text, nothing odd', altered: false, cut: false });
  });

  test('a Windows line ending is a line ending; a carriage return alone is shown as a new line and counted', () => {
    assert.deepEqual(sanitizeChecked('one\r\ntwo', 100), { text: 'one\ntwo', altered: false, cut: false });
    assert.deepEqual(sanitizeChecked('echo safe\rrm -rf x', 100), { text: 'echo safe\nrm -rf x', altered: true, cut: false });
  });

  test('megabytes cost the same as a page: only the start is cleaned, and the cut is said', () => {
    const started = performance.now();
    const shown = sanitizeChecked(`${'\u200b'.repeat(3_000_000)}hidden at the end`, 50);
    assert.ok(performance.now() - started < 1_000);
    assert.equal(shown.altered, true);
    const long = sanitizeChecked('word '.repeat(1_000_000), 20);
    assert.equal(long.altered, true);
    assert.equal(long.text?.length, 20);
    assert.ok(long.text.endsWith('…'));
  });

  test('masks secrets', () => {
    assert.equal(sanitize(`key ${fakeAnthropicKey}`, 100), 'key [hidden]');
  });

  test('oneLine collapses whitespace', () => {
    assert.equal(sanitize('  one\n\n two\t three  ', 100, true), 'one two three');
  });

  test('cuts long text with an ellipsis, total length equal to max', () => {
    const out = sanitize('x'.repeat(50), 10) ?? '';
    assert.equal(out, 'x'.repeat(9) + '…');
    assert.equal(out.length, 10);
    assert.equal(sanitize('x'.repeat(10), 10), 'x'.repeat(10));
  });
});

describe('maskSecrets: a password as its own word, a short one, an address with no user', () => {
  // Built from pieces, like the keys above.
  const pass = 'hunter' + '2pass';
  const hidden = (text: string): void => {
    const out = maskSecrets(text);
    assert.ok(!out.includes(pass), `still in sight: ${out}`);
    assert.ok(out.includes('[hidden]'), out);
  };

  test('sshpass -p, docker login -p and redis-cli -a', () => {
    hidden(`sshpass -p ${pass} ssh deploy@host.example.test`);
    hidden(`docker login -u ana -p ${pass} registry.example.test`);
    hidden(`podman login -u ana -p ${pass}`);
    hidden(`redis-cli -h cache.example.test -a ${pass} ping`);
    assert.equal(maskSecrets(`sshpass -p ${pass} ssh host`), 'sshpass -p [hidden] ssh host');
  });

  test('an address whose user is empty', () => {
    assert.equal(maskSecrets(`redis://:${pass}@cache.example.test:6379`), 'redis://:[hidden]@cache.example.test:6379');
  });

  test('a setting given as two words', () => {
    hidden(`aws configure set aws_secret_access_key ${pass}`);
    hidden(`npm config set //registry.example.test/:_authToken ${pass}`);
  });

  test('a short password after its name', () => {
    assert.equal(maskSecrets('PGPASSWORD=admin psql -h db'), 'PGPASSWORD=[hidden] psql -h db');
    assert.equal(maskSecrets('password=1234'), 'password=[hidden]');
    assert.equal(maskSecrets('db_pass: abc'), 'db_pass: [hidden]');
    assert.equal(maskSecrets('MYSQL_PWD=abc mysqldump x'), 'MYSQL_PWD=[hidden] mysqldump x');
  });

  test('everyday commands that only look alike stay as they are', () => {
    for (const plain of [
      'ssh -p 2222 host.example.test',
      'docker run -p 8080:80 site',
      'mkdir -p a/b && docker login registry.example.test',
      'cp -a src dst',
      'git config set user.name ana',
      'npm config set registry https://registry.example.test',
      'password: null',
      '"password": ""',
      'PWD=/tmp ls',
      'pwd: /srv',
      'cd "$OLDPWD"',
      'max_tokens=4096',
    ]) {
      assert.equal(maskSecrets(plain), plain);
    }
  });

  test('the new shapes take time in proportion to the text', () => {
    const hostile = [`sshpass ${'a '.repeat(80_000)}-p`, 'docker login '.repeat(20_000), 'config set '.repeat(20_000), `redis-cli${' -a'.repeat(60_000)}`, '://:'.repeat(50_000), 'PWD='.repeat(50_000), `${'pass_'.repeat(40_000)}=`];
    for (const text of hostile) {
      const started = performance.now();
      maskSecrets(text);
      assert.ok(performance.now() - started < 3_000, `${text.slice(0, 20)} took too long`);
    }
  });
});
