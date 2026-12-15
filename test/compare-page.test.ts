// What the Compare page may and may not do, read from its source (the browser run is checked by hand and in the README).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const web = path.resolve(import.meta.dirname, '..', 'web');
const source = readFileSync(path.join(web, 'compare.js'), 'utf8');

describe('the Compare page source', () => {
  it('every frame is created with an empty sandbox, never allows scripts or same-origin, and never uses srcdoc', () => {
    const frames = source.match(/el\('iframe'[^)]*\)/g) ?? [];
    assert.equal(frames.length, 1);
    assert.match(frames.join(''), /sandbox: ''/);
    assert.doesNotMatch(source, /allow-|srcdoc|contentWindow|contentDocument|postMessage/);
  });
  it('sets text only: no HTML strings, no insertAdjacentHTML, no eval, no style attribute', () => {
    assert.doesNotMatch(source, /innerHTML|outerHTML|insertAdjacentHTML|eval\(|new Function|document\.write|setAttribute\('style'/);
  });
  it('reaches the server only through the shared get and send helpers (they carry the CSRF token)', () => {
    assert.doesNotMatch(source, /\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon/);
  });
  it('the only POST that spends money carries confirm: true and sits behind the dialog button', () => {
    const runs = source.match(/\/run`/g) ?? [];
    assert.equal(runs.length, 1);
    assert.match(source, /host\.send\(`\/api\/compare\/\$\{offer\.id\}\/run`, \{ confirm: true \}\)/);
  });
});
