// What the Compare view says: how money is written, which column gets a mark and the sentence at the top.
// The logic lives in web/compare-logic.js (no page in it), loaded here as it is.
import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';

interface Arm {
  name: string;
  kind: 'baseline' | 'skill' | 'plugin';
  attempts: unknown[];
  successes: number;
  meanCostUsd: number | null;
  verdict: string;
}
interface Result {
  taskKind: 'code' | 'design';
  arms: Arm[];
  recommendation: { action: string; candidate: string | null; text: string | null } | null;
}
type Words = Record<string, unknown>;
interface Logic {
  money(n: number): string;
  highlight(result: Result): { arm: Arm; kind: 'best' | 'most' } | null;
  takeaway(result: Result, t: Words): [string, string, string | null];
}
interface Text {
  CMP: Record<'en' | 'es', Words>;
}
const web = path.resolve(import.meta.dirname, '..', 'web');
const logic = (await import(pathToFileURL(path.join(web, 'compare-logic.js')).href)) as Logic;
const text = (await import(pathToFileURL(path.join(web, 'compare-text.js')).href)) as Text;
const en = text.CMP.en;

const arm = (name: string, kind: Arm['kind'], successes: number, n: number, cost: number, verdict: string): Arm => ({
  name,
  kind,
  attempts: Array.from({ length: n }, () => ({})),
  successes,
  meanCostUsd: cost,
  verdict,
});
const result = (verdict: string, recommendation: Result['recommendation'], baseWins = 1, helperWins = 2, n = 2, cost = 0.003): Result => ({
  taskKind: 'code',
  arms: [arm('baseline', 'baseline', baseWins, n, cost, 'baseline'), arm('helper', 'skill', helperWins, n, cost, verdict)],
  recommendation,
});
const NONE = { action: 'none', candidate: null, text: 'do not install anything for this task' };

describe('money', () => {
  it('has 3 decimals below $0.10, 2 from there up, and a mark for a trace', () => {
    assert.equal(logic.money(0.003), '$0.003');
    assert.equal(logic.money(0.0126), '$0.013');
    assert.equal(logic.money(0.0999), '$0.100');
    assert.equal(logic.money(0.1), '$0.10');
    assert.equal(logic.money(4.2), '$4.20');
    assert.equal(logic.money(0.0004), '<$0.001');
    assert.equal(logic.money(0), '$0.00');
  });
  it('the estimate in the words uses it too (the same cost reads the same everywhere)', () => {
    assert.equal((en.cost as (n: number) => string)(0.003), '≈ $0.003');
    assert.equal((text.CMP.es.confirmRun as (n: number) => string)(0.003), 'Correr y gastar unos $0.003');
  });
});

describe('the mark on a column', () => {
  it('"Best here" only for a clear improvement', () => {
    const mark = logic.highlight(result('clear_improvement', null, 0, 5, 5));
    assert.deepEqual([mark?.arm.name, mark?.kind], ['helper', 'best']);
  });
  it('without one it never says best: "Most passes" for the one that worked strictly more often', () => {
    const mark = logic.highlight(result('insufficient', NONE));
    assert.deepEqual([mark?.arm.name, mark?.kind], ['helper', 'most']);
  });
  it('a tie, or nothing that worked, gets no mark', () => {
    assert.equal(logic.highlight(result('insufficient', NONE, 2, 2)), null);
    assert.equal(logic.highlight(result('insufficient', NONE, 0, 0)), null);
  });
  it('a worse option is never marked best', () => {
    const mark = logic.highlight(result('worse', NONE, 2, 1));
    assert.notEqual(mark?.kind, 'best');
  });
});

describe('the sentence at the top', () => {
  it('a clear improvement says who did best and why it is not luck', () => {
    const [head, detail, advice] = logic.takeaway(result('clear_improvement', null, 0, 5, 5), en);
    assert.match(head, /^helper did best: 5 of 5 tries worked/);
    assert.match(detail, /unlikely to be luck/);
    assert.equal(advice, null);
  });
  it('not enough evidence says there is no clear winner, with the number of tries, and shows the plugin advice', () => {
    const [head, detail, advice] = logic.takeaway(result('insufficient', NONE), en);
    assert.equal(head, 'No clear winner: with 2 tries each, the differences could be luck.');
    assert.doesNotMatch(`${head} ${detail}`, /did best|Best here/);
    assert.equal(advice, 'do not install anything for this task');
    assert.equal((en.takeAdvice as (s: string) => string)(advice), 'The plugin suggests: do not install anything for this task');
  });
  it('without a recommendation there is no advice line, and it still does not claim a winner', () => {
    const [head, , advice] = logic.takeaway(result('insufficient', null), en);
    assert.match(head, /^No clear winner/);
    assert.equal(advice, null);
    assert.equal(logic.takeaway(result('insufficient', { action: 'none', candidate: null, text: null }), en)[2], null);
  });
  it('when nothing did better than Claude alone it says that, and still shows the advice', () => {
    const [head, , advice] = logic.takeaway(result('worse', NONE, 2, 1), en);
    assert.equal(head, en.takeNone);
    assert.equal(advice, NONE.text);
  });
  it('one try each is singular, and Spanish says the same things', () => {
    assert.equal(logic.takeaway(result('insufficient', NONE, 0, 1, 1), en)[0], 'No clear winner: with 1 try each, the differences could be luck.');
    const [head, , advice] = logic.takeaway(result('insufficient', NONE), text.CMP.es);
    assert.equal(head, 'Sin ganador claro: con 2 intentos cada una, las diferencias podrían ser suerte.');
    assert.match((text.CMP.es.takeAdvice as (s: string) => string)(advice ?? ''), /^El plugin sugiere: /);
  });
});

describe('the words of the cap on spending, in both languages', () => {
  it('say what each run stops at, or that the plugin is too old to cap it', () => {
    assert.equal((en.confirmCap as (s: string) => string)('$0.25'), 'Each run stops at $0.25.');
    assert.equal((text.CMP.es.confirmCap as (s: string) => string)('$0.25'), 'Cada corrida se detiene en $0.25.');
    assert.match(en.confirmNoCap as string, /too old/);
    assert.match(text.CMP.es.confirmNoCap as string, /viejo/);
    assert.equal(en.mostPasses, 'Most passes');
    assert.equal(text.CMP.es.mostPasses, 'Más aciertos');
  });
});
