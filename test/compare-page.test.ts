// What the Compare page may and may not do, read from its source (the browser run is checked by hand and in the README).
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const web = path.resolve(import.meta.dirname, '..', 'web');
// The view lives in compare.js and in the parts next to it (lib/compare-*.js).
const parts = ['compare.js', ...readdirSync(path.join(web, 'lib')).filter((f) => f.startsWith('compare-')).map((f) => `lib/${f}`)];
const source = parts.map((f) => readFileSync(path.join(web, f), 'utf8')).join('\n');
const css = readFileSync(path.join(web, 'style.css'), 'utf8');
const words = readFileSync(path.join(web, 'compare-text.js'), 'utf8');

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
  it('has no leftovers of the old before/after slider, its tabs or the big scoreboard', () => {
    assert.doesNotMatch(source, /slidingStage|clampSlider|armName|pickArm|scoreboard|role: 'tab'|role: 'slider'/);
    assert.doesNotMatch(css, /\.handle|\.knob|\.stage\b|table\.score|\.tabs\b/);
    assert.doesNotMatch(words, /sliderHelp|comparedWith|scoreboard/);
  });
  it('lays the options out as columns whose rows are shared (subgrid), one row per kind of cell', () => {
    const rows = new Set([...source.matchAll(/(?:cell\('|'data-row': ')(\w+)/g)].map((m) => m[1]));
    assert.deepEqual([...rows].sort(), ['act', 'cost', 'made', 'scan', 'time', 'verdict', 'worked'].sort().concat('head').sort());
    assert.match(css, /--rows: 8;/);
    assert.match(css, /grid-template-rows: subgrid/);
    assert.match(css, /scroll-snap-type: x mandatory/);
  });
  it('names the columns and the rows for screen readers, and keeps both languages complete', () => {
    assert.match(source, /'aria-labelledby': id/);
    assert.match(source, /el\('h4', \{ class: row === 'act'/);
    for (const key of ['bestHere', 'keepAlone', 'colMade', 'colOf', 'prevCol', 'nextCol', 'slower', 'pricier', 'takeBest', 'takeUnproven']) {
      assert.equal(words.split(`    ${key}:`).length, 3, `${key} is in English and Spanish`);
    }
  });
});
