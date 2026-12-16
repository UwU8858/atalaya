// Bug from the first real run (15-dic): the confirm dialog printed the word "null".
// The browser's own append() turns null into the text "null" (the page's el() helper skips it, append does not),
// so no argument of a native .append(...) call may fall back to null or undefined.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const web = path.resolve(import.meta.dirname, '..', 'web');

/** The top-level arguments of every `.append(` call in a source file. */
function appendArguments(source: string): string[] {
  const out: string[] = [];
  let at = source.indexOf('.append(');
  while (at !== -1) {
    let depth = 0;
    let current = '';
    let quote: string | null = null;
    for (let i = at + '.append('.length; i < source.length; i++) {
      const c = source[i] as string;
      if (quote !== null) {
        current += c;
        if (c === '\\') current += source[++i] ?? '';
        else if (c === quote) quote = null;
        continue;
      }
      if (c === "'" || c === '"' || c === '`') quote = c;
      if (depth === 0 && (c === ',' || c === ')')) {
        if (current.trim() !== '') out.push(current.trim());
        current = '';
        if (c === ')') break;
        continue;
      }
      if ('([{'.includes(c)) depth++;
      if (')]}'.includes(c)) depth--;
      current += c;
    }
    at = source.indexOf('.append(', at + 1);
  }
  return out;
}

describe('native append() never receives null', () => {
  it('finds the arguments of an append call (self-check)', () => {
    assert.deepEqual(appendArguments("x.append(el('p', {}), a ? b : null)"), ["el('p', {})", 'a ? b : null']);
  });
  for (const file of ['compare.js', 'app.js', ...readdirSync(path.join(web, 'lib')).map((f) => `lib/${f}`)]) {
    it(`${file}: no append argument falls back to null or undefined`, () => {
      const bad = appendArguments(readFileSync(path.join(web, file), 'utf8')).filter((arg) => /:\s*(null|undefined)\s*$/.test(arg) || /^(null|undefined)$/.test(arg));
      assert.deepEqual(bad, []);
    });
  }
});
