// The server writes its refusals in English, with a code. The page says them in the language of the person, by that
// code: every code a button of the page can get back must have its words in English AND in Spanish. A new code added to
// the server without its words fails here.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');
// The page's own files (plain JavaScript, with nothing of a browser in these three).
type Words = Record<string, string | ((said: string | null) => string)>;
type Texts = Record<'en' | 'es', { errors: Words }>;
type Reply = { ok: boolean; status: number; body: Record<string, unknown> };
const page = <T>(file: string): Promise<T> => import(pathToFileURL(path.join(root, 'web', file)).href) as Promise<T>;
const { TEXT } = await page<{ TEXT: Texts }>('lib/text.js');
const { CMP } = await page<{ CMP: Texts }>('compare-text.js');
const { refusalText } = await page<{ refusalText: (lang: string, table: Words, result: Reply, fallback: string) => string }>('lib/errors.js');
const sources = (readdirSync(path.join(root, 'src'), { recursive: true }) as string[]).filter((file) => file.endsWith('.ts')).map((file) => readFileSync(path.join(root, 'src', file), 'utf8'));

/** Codes the page never shows by its table: it decides by the HTTP status, or the reply is not to a button of the page. */
const NOT_SHOWN_BY_CODE = new Set([
  'wait_not_found', // 404 on an answer: "already answered"
  'wait_closed', // 409 on an answer: "already answered"
  'bad_key', // the start link: the page shows its own "this link was already used" screen
  'no_results', // GET of a result: the Compare view shows its own "no results" state
  'broken', // a problem reading the plugin's files: shown from the summary, with its own words
  'newer_schema',
  'stopped', // the outcome of a run, shown as the last error of the offer
]);

function serverCodes(): string[] {
  const found = new Set<string>();
  const patterns = [
    /\b(?:fail|refuse|sendError)\(\s*(?:reply,\s*)?\d{3},\s*'([a-z_]+)'/g, // fail(409, 'busy', ...)
    /\bnew \w*Error\('([a-z_]+)'/g, // new OpenArgumentError('bad_name', ...)
    /\b(?:error|code): '([a-z_]+)'/g, // { ok: false, error: 'busy' }
    /validation === undefined \? '([a-z_]+)' : '([a-z_]+)'/g, // a body that is not valid: 'bad_request' or 'invalid_body'
  ];
  for (const source of sources) for (const pattern of patterns) for (const match of source.matchAll(pattern)) for (const code of match.slice(1)) found.add(code);
  return [...found].filter((code) => !NOT_SHOWN_BY_CODE.has(code)).sort();
}

const words = (lang: 'en' | 'es'): Words => ({ ...TEXT[lang].errors, ...CMP[lang].errors });
const reply = (status: number, body: Record<string, unknown>): Reply => ({ ok: false, status, body });

describe('the words of the page for what the server refuses', () => {
  it('finds the codes of the server (a sanity check of the scan itself)', () => {
    const codes = serverCodes();
    for (const expected of ['invalid_answers', 'wrong_answer', 'view_only', 'folder_missing', 'bad_name', 'busy', 'not_trusted', 'claude_failed', 'no_plugin', 'invalid_body', 'too_many', 'internal']) assert.ok(codes.includes(expected), expected);
    assert.ok(codes.length >= 20, `only ${String(codes.length)} codes found`);
  });

  it('every code has its words in English and in Spanish, and they are not the same sentence', () => {
    for (const code of serverCodes()) {
      const en = words('en')[code];
      const es = words('es')[code];
      assert.ok(en !== undefined, `no English words for "${code}"`);
      assert.ok(es !== undefined, `no Spanish words for "${code}"`);
      const say = (value: Words[string] | undefined): string => (typeof value === 'function' ? value('x: detail') : String(value));
      assert.notEqual(say(en), '');
      assert.notEqual(say(en), say(es), code);
    }
  });

  it('both languages have the same codes', () => {
    assert.deepEqual(Object.keys(TEXT.en.errors).sort(), Object.keys(TEXT.es.errors).sort());
    assert.deepEqual(Object.keys(CMP.en.errors).sort(), Object.keys(CMP.es.errors).sort());
  });

  it('Spanish never shows the English sentence of the server; English keeps it; no answer or an unknown code is the fallback', () => {
    const refused = reply(400, { error: 'wrong_answer', message: 'This request can only be denied from here.' });
    const es = TEXT.es.errors;
    assert.equal(refusalText('es', es, refused, 'respaldo'), es.wrong_answer);
    assert.equal(refusalText('es', es, reply(502, { error: 'claude_failed', message: 'claude could not open the terminal: exit 3' }), 'respaldo'), 'claude no pudo abrir la terminal: exit 3');
    assert.equal(refusalText('es', es, reply(502, { error: 'claude_failed' }), 'respaldo'), 'claude no pudo abrir la terminal.');
    assert.equal(refusalText('es', es, reply(500, { error: 'never_heard_of_it', message: 'English words' }), 'respaldo'), 'respaldo');
    assert.equal(refusalText('es', { ...es, ...CMP.es.errors }, reply(409, { error: 'busy', message: 'x' }), 'respaldo'), CMP.es.errors.busy, 'a view can word a code its own way');
    assert.equal(refusalText('es', es, reply(0, {}), 'respaldo'), 'respaldo');
    const en = TEXT.en.errors;
    assert.equal(refusalText('en', en, refused, 'fallback'), 'This request can only be denied from here.');
    assert.equal(refusalText('en', en, reply(400, { error: 'wrong_answer' }), 'fallback'), en.wrong_answer);
    assert.equal(refusalText('en', en, reply(500, {}), 'fallback'), 'fallback');
    // A code named like something every object has must not find it.
    assert.equal(refusalText('en', en, reply(500, { error: 'constructor' }), 'fallback'), 'fallback');
  });
});
