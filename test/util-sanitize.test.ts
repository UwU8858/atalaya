import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { isTruncated, maskSecrets, sanitize } from '../src/util/sanitize.ts';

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

describe('isTruncated', () => {
  test('is true only above the maximum', () => {
    assert.equal(isTruncated('abc', 3), false);
    assert.equal(isTruncated('abcd', 3), true);
  });
});
