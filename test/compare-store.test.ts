// Reading the plugin's files: offers, progress and results, including the files that are broken, newer than we
// understand, or hostile.
import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { adoptLines, findOffer, readOffers, readProgress, readResult } from '../src/compare/store.ts';
import { at, ID, ID2, makeData, offerRecord, put, resultDoc } from './helpers/compare.ts';
import { tempDir } from './helpers/hooks.ts';

describe('the empty state', () => {
  it('no data folder, no offers.jsonl, an empty file: no offers and no problem', () => {
    assert.deepEqual(readOffers('/no/such/folder'), { offers: [], problem: null });
    const dir = tempDir('empty');
    assert.deepEqual(readOffers(dir), { offers: [], problem: null });
    writeFileSync(path.join(dir, 'offers.jsonl'), '');
    assert.deepEqual(readOffers(dir), { offers: [], problem: null });
  });
});

describe('offers.jsonl', () => {
  it('the last line of an id wins and dismissed offers are left out', () => {
    const data = makeData({ offers: [offerRecord(ID, 'pending'), offerRecord(ID2, 'pending'), offerRecord(ID, 'running'), offerRecord(ID2, 'dismissed')] });
    const { offers } = readOffers(data.dir);
    assert.deepEqual(offers.map((o) => [o.id, o.status]), [[ID, 'running']]);
  });
  it('skips a broken line and says so, but keeps the good ones', () => {
    const dir = tempDir('broken');
    writeFileSync(path.join(dir, 'offers.jsonl'), `{not json\n${JSON.stringify(offerRecord(ID, 'pending'))}\n`);
    const read = readOffers(dir);
    assert.equal(read.offers.length, 1);
    assert.equal(read.problem, 'broken');
  });
  it('refuses a record of a newer schema and says so', () => {
    const dir = tempDir('newer');
    writeFileSync(path.join(dir, 'offers.jsonl'), `${JSON.stringify(offerRecord(ID, 'pending', { v: 2 }))}\n`);
    const read = readOffers(dir);
    assert.deepEqual(read.offers, []);
    assert.equal(read.problem, 'newer_schema');
  });
  it('ignores records with a bad id or status and other kinds of line', () => {
    const dir = tempDir('ids');
    const lines = [offerRecord('../../etc', 'pending'), offerRecord('20261215-101500-ZZZZZZ', 'pending'), offerRecord(ID, 'weird'), { type: 'other', id: ID2 }];
    writeFileSync(path.join(dir, 'offers.jsonl'), `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`);
    assert.deepEqual(readOffers(dir).offers, []);
  });
  it('cleans text and keeps only plain GitHub links', () => {
    const dir = tempDir('text');
    const record = offerRecord(ID, 'pending', {
      task: 'Do it\u202e with token=abcdefghijklmnop \u0007',
      candidates: [
        { name: 'ok', kind: 'plugin', source: 'example', url: 'https://github.com/example/ok', risk: 'none', score: 0 },
        { name: 'evil', kind: 'skill', source: '', url: 'javascript:alert(1)', risk: 'low', score: 3 },
        { name: 'odd', kind: 'skill', source: '', url: 'https://example.com/x', risk: 'low', score: 3 },
      ],
    });
    writeFileSync(path.join(dir, 'offers.jsonl'), `${JSON.stringify(record)}\n`);
    const [offer] = readOffers(dir).offers;
    assert.ok(offer);
    assert.ok(!offer.task.includes('abcdefghijklmnop'));
    assert.ok(!offer.task.includes('\u202e') && !offer.task.includes(String.fromCharCode(7)));
    assert.deepEqual(offer.candidates.map((c) => c.url), ['https://github.com/example/ok', '', '']);
    assert.deepEqual(offer.candidates[1]?.adopt, []);
  });
  it('an offer with no task (missing, null or only spaces) is read with an empty text and nothing else is lost', () => {
    const data = makeData({ offers: [offerRecord(ID, 'pending', { task: undefined }), offerRecord(ID2, 'pending', { task: null, project: '' })] });
    const { offers, problem } = readOffers(data.dir);
    assert.equal(problem, null);
    assert.equal(offers.length, 2);
    for (const offer of offers) {
      assert.equal(offer.task, '');
      assert.equal(offer.candidates.length, 1);
      assert.ok(offer.createdMs > 0);
    }
    assert.equal(offers.find((o) => o.id === ID2)?.project, '');
    assert.equal(readOffers(makeData({ offers: [offerRecord(ID, 'pending', { task: '   ' })] }).dir).offers[0]?.task.trim(), '');
  });
  it('findOffer needs a real id', () => {
    const data = makeData();
    assert.ok(findOffer(data.dir, ID));
    assert.equal(findOffer(data.dir, '../x'), null);
    assert.equal(findOffer(data.dir, ID2), null);
  });
});

describe('adoptLines', () => {
  it('builds lines to copy only from a plain GitHub url and a plain name', () => {
    assert.deepEqual(adoptLines('plugin', 'kit', 'labs', 'https://github.com/labs/kit'), ['/plugin marketplace add labs/kit', '/plugin install kit@labs']);
    assert.deepEqual(adoptLines('skill', 'ui', '', 'https://github.com/o/ui.git'), ['git clone https://github.com/o/ui.git ~/.claude/skills/ui']);
    assert.deepEqual(adoptLines('skill', 'ui; rm -rf /', '', 'https://github.com/o/ui'), []);
    assert.deepEqual(adoptLines('skill', 'ui', '', 'https://github.com/o/ui; curl evil'), []);
    assert.deepEqual(adoptLines('skill', 'ui', '', ''), []);
  });
});

describe('progress.json', () => {
  const progress = (extra: Record<string, unknown> = {}): string =>
    JSON.stringify({ schema_version: 1, kind: 'comparison-progress', state: 'running', runs_total: 6, runs_done: 2, current: { arm: 'a', rep: 3, status: 'running' }, cost_usd_so_far: 0.01, elapsed_s: 3, runs: [{ arm: 'baseline', rep: 1, status: 'done', success: true, duration_s: 1, cost_usd: 0.01 }], ...extra });
  it('reads a good one', () => {
    const dir = tempDir('prog');
    put(dir, 'p/progress.json', progress());
    const view = readProgress(dir, 'p/progress.json');
    assert.equal(view?.runsDone, 2);
    assert.equal(view.runs.length, 1);
  });
  it('gives null for broken, newer, wrong kind, missing, hostile paths', () => {
    const dir = tempDir('prog');
    put(dir, 'bad.json', '{nope');
    put(dir, 'new.json', progress({ schema_version: 2 }));
    put(dir, 'kind.json', progress({ kind: 'comparison-result' }));
    for (const rel of ['bad.json', 'new.json', 'kind.json', 'missing.json', '../x.json', '/etc/passwd', null]) assert.equal(readProgress(dir, rel), null, String(rel));
  });
});

describe('results.json', () => {
  it('reads the options, the attempts and the pages', () => {
    const data = makeData();
    const result = readResult(data.dir, ID);
    assert.ok(!('error' in result));
    assert.equal(result.arms.length, 2);
    assert.equal(result.arms[1]?.successes, 1);
    const cand = at(result.arms, 1);
    const att = at(cand.attempts, 0);
    assert.equal(att.entry?.url, `/api/compare/${ID}/file/artifacts/helper-skill/1/index.html`);
    assert.ok(att.diff?.includes('<b>y</b>'), 'the diff is kept as plain text for the page to escape');
    assert.deepEqual(cand.adopt, ['git clone https://github.com/example-org/helper-skill ~/.claude/skills/helper-skill']);
  });
  it('answers not_found, no_results, broken and newer_schema', () => {
    assert.deepEqual(readResult(makeData().dir, ID2), { error: 'not_found' });
    assert.deepEqual(readResult(makeData({ offers: [offerRecord(ID, 'pending')] }).dir, ID), { error: 'no_results' });
    assert.deepEqual(readResult(makeData({ results: '{broken' }).dir, ID), { error: 'broken' });
    assert.deepEqual(readResult(makeData({ results: resultDoc({ schema_version: 2 }) }).dir, ID), { error: 'newer_schema' });
    assert.deepEqual(readResult(makeData({ results: resultDoc({ arms: [] }) }).dir, ID), { error: 'broken' });
    assert.deepEqual(readResult(makeData({ results: JSON.stringify([1, 2]) }).dir, ID), { error: 'broken' });
  });
  it('drops hostile paths: parent parts, absolute, symbolic links, other folders', () => {
    const outside = tempDir('outside');
    writeFileSync(path.join(outside, 'secret.txt'), 'TOP-SECRET');
    for (const diff_path of ['../../../../../../etc/passwd', '/etc/passwd', 'runs/baseline/1/../../../results.json', '~/x', 'runs\\x']) {
      const data = makeData({ results: resultDoc({}, { diff_path, entry: diff_path }) });
      const result = readResult(data.dir, ID);
      assert.ok(!('error' in result));
      for (const arm of result.arms) for (const a of arm.attempts) assert.deepEqual([a.diff, a.entry], [null, null], diff_path);
    }
    const data = makeData();
    symlinkSync(path.join(outside, 'secret.txt'), path.join(data.results, 'runs', 'baseline', '1', 'leak.patch'));
    symlinkSync(path.join(outside, 'secret.txt'), path.join(data.results, 'artifacts', 'baseline', '1', 'leak.html'));
    const hostile = resultDoc({}, { diff_path: 'runs/baseline/1/leak.patch', entry: 'artifacts/baseline/1/leak.html' });
    writeFileSync(path.join(data.results, 'results.json'), JSON.stringify(hostile));
    const read = readResult(data.dir, ID);
    assert.ok(!('error' in read));
    assert.ok(!JSON.stringify(read).includes('TOP-SECRET'));
    assert.equal(read.arms[0]?.attempts[0]?.diff, null);
    assert.equal(read.arms[0].attempts[0].entry, null);
  });
  it('does not take an entry outside artifacts/ or of a type that is not allowed', () => {
    const data = makeData();
    put(data.results, 'artifacts/baseline/1/run.py', 'print(1)');
    put(data.results, 'artifacts/baseline/1/data.json', '{}');
    for (const entry of ['results.json', 'runs/baseline/1/diff.patch', 'artifacts/baseline/1/run.py', 'artifacts/baseline/1/data.json']) {
      writeFileSync(path.join(data.results, 'results.json'), JSON.stringify(resultDoc({}, { entry })));
      const result = readResult(data.dir, ID);
      assert.ok(!('error' in result));
      assert.equal(result.arms[0]?.attempts[0]?.entry, null, entry);
    }
  });
  it('a results path that leaves the data folder gives no results', () => {
    const data = makeData({ offers: [offerRecord(ID, 'done', { results_path: '../../elsewhere/results.json' })] });
    assert.deepEqual(readResult(data.dir, ID), { error: 'no_results' });
  });
  it('a results folder that is a symbolic link gives no results', () => {
    const data = makeData();
    const other = tempDir('other');
    put(other, 'results.json', JSON.stringify(resultDoc()));
    const dir = tempDir('linked');
    put(dir, 'offers.jsonl', `${JSON.stringify(offerRecord(ID, 'done'))}\n`);
    mkdirSync(path.join(dir, 'offers', ID), { recursive: true });
    symlinkSync(other, path.join(dir, 'offers', ID, 'results'));
    assert.deepEqual(readResult(dir, ID), { error: 'no_results' });
    assert.ok(!('error' in readResult(data.dir, ID)));
  });
  it('keeps a diff of a hostile text as text and masks secrets in it', () => {
    const data = makeData();
    put(data.results, 'runs/baseline/1/diff.patch', '+<script>alert(1)</script>\n+token = abcdefghijklmnopqrstuv\n');
    const result = readResult(data.dir, ID);
    assert.ok(!('error' in result));
    const diff = result.arms[0]?.attempts[0]?.diff ?? '';
    assert.ok(diff.includes('<script>alert(1)</script>'));
    assert.ok(!diff.includes('abcdefghijklmnopqrstuv'));
  });
});

describe('what the plugin leaves empty', () => {
  it('a candidate with no source, or one that says "null" in words, shows no word "null" anywhere', () => {
    const odd = offerRecord(ID, 'pending', { candidates: [{ name: 'a', kind: 'skill', source: null, url: null, risk: null, score: null, scan: null }, { name: 'b', kind: 'plugin', source: 'null', url: '', risk: 'none', score: 0 }] });
    const { offers } = readOffers(makeData({ offers: [odd] }).dir);
    const candidates = at(offers, 0).candidates;
    assert.deepEqual(candidates.map((c) => [c.source, c.risk]), [['', 'none'], ['', 'none']]);
    assert.doesNotMatch(JSON.stringify(candidates), /"(?:null|undefined)"/);
  });
  it('the plugin’s own recommendation sentence is kept (cleaned), or null when there is none', () => {
    const withText = readResult(makeData({ results: resultDoc({ analysis: { comparisons: [], recommendation: { action: 'none', candidate: null, text: 'do not install anything for this task' } } }) }).dir, ID);
    assert.ok(!('error' in withText));
    assert.deepEqual(withText.recommendation, { action: 'none', candidate: null, text: 'do not install anything for this task' });
    const without = readResult(makeData().dir, ID);
    assert.ok(!('error' in without));
    assert.equal(without.recommendation?.text, null);
  });
});
