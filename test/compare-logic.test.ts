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
  starsText(n: number): string;
  agoText(ms: number, now: number, lang: string, today: string): string;
  reputationLine(rep: Rep | null | undefined, now: number, lang: string, w: Words): string;
  offerWhen(offer: OfferLike, lang: string, now?: number): string;
  offerLabel(offer: OfferLike, lang: string, t: Words, name?: string): string;
  offerSummary(offer: OfferLike, lang: string, t: Words, name?: string): string;
  offerIntro(offer: OfferLike, lang: string, t: Words): string;
  leftOutLine(excluded: { name: string; trust: string | null; stars: number | null; risk: string }, minTrust: string | null, w: Words): string;
}
interface OfferLike {
  id: string;
  project: string;
  task: string;
  createdMs: number;
  candidates: unknown[];
  estimateUsd: number | null;
}
interface Rep {
  stars: number | null;
  pushedMs: number | null;
  license: string | null;
  trust: string;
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

describe('the reputation line', () => {
  const NOW = Date.parse('2026-12-15T12:00:00Z');
  const DAY = 86_400_000;
  const w = (lang: 'en' | 'es'): Words => text.CMP[lang].rep as Words;
  const rep = (extra: Partial<Rep> = {}): Rep => ({ stars: 1234, pushedMs: NOW - 14 * DAY, license: 'MIT', trust: 'established', ...extra });

  it('writes stars short', () => {
    assert.deepEqual([0, 7, 999, 1000, 1234, 9999, 10_000, 12_500, 999_999, 1_500_000].map((n) => logic.starsText(n)), ['0', '7', '999', '1k', '1.2k', '9.9k', '10k', '13k', '1M', '1.5M']);
  });
  it('says how long ago in the language of the page', () => {
    const at = (days: number, lang: string): string => logic.agoText(NOW - days * DAY, NOW, lang, 'today');
    assert.equal(at(0, 'en'), 'today');
    assert.equal(at(3, 'en'), '3 days ago');
    assert.equal(at(14, 'en'), '2 weeks ago');
    assert.equal(at(90, 'en'), '3 months ago');
    assert.equal(at(800, 'en'), '2 years ago');
    assert.equal(at(14, 'es'), 'hace 2 semanas');
    assert.equal(at(-5, 'en'), 'today', 'a date ahead of the clock is never "in 5 days"');
  });
  it('the whole line, in English and in Spanish', () => {
    assert.equal(logic.reputationLine(rep(), NOW, 'en', w('en')), '★ 1.2k · updated 2 weeks ago · MIT · Established');
    assert.equal(logic.reputationLine(rep(), NOW, 'es', w('es')), '★ 1.2k · actualizado hace 2 semanas · MIT · Consolidado');
  });
  it('leaves out what is not known, and says so when nothing is', () => {
    assert.equal(logic.reputationLine(rep({ license: null, pushedMs: null }), NOW, 'en', w('en')), '★ 1.2k · Established');
    assert.equal(logic.reputationLine(rep({ stars: null, license: null, pushedMs: null, trust: 'unknown' }), NOW, 'en', w('en')), 'no GitHub data · Unknown');
  });
  it('draws nothing for an offer from an older plugin', () => {
    assert.equal(logic.reputationLine(null, NOW, 'en', w('en')), '');
    assert.equal(logic.reputationLine(undefined, NOW, 'es', w('es')), '');
  });
  it('has a word for every trust level in both languages', () => {
    for (const lang of ['en', 'es'] as const) for (const level of ['official', 'established', 'emerging', 'unknown', 'stale']) assert.equal(typeof (w(lang).trust as Record<string, string>)[level], 'string');
  });
});

describe('naming an offer that came without a task', () => {
  const offer = (over: Partial<OfferLike> = {}): OfferLike => ({ id: '20261215-093000-0a5e11', project: 'demo-api', task: '', createdMs: Date.UTC(2026, 11, 15, 9, 30), candidates: [{}, {}], estimateUsd: 2.1, ...over });
  const bad = /[:·]\s*$|^\s*[:·]|undefined|null|^$|:\s*:|·\s*·/;
  it('uses the task when there is one', () => {
    assert.equal(logic.offerLabel(offer({ task: 'Fix the date' }), 'en', en), 'Fix the date');
    assert.equal(logic.offerSummary(offer({ task: 'Fix the date' }), 'en', en), 'demo-api · Fix the date');
  });
  it('falls back to the project and the date, never an empty text or a hanging separator', () => {
    for (const lang of ['en', 'es'] as const) {
      const t = text.CMP[lang];
      for (const o of [offer(), offer({ task: '   ' }), offer({ project: '' }), offer({ createdMs: 0 }), offer({ project: '', createdMs: 0 })]) {
        for (const s of [logic.offerLabel(o, lang, t), logic.offerSummary(o, lang, t), logic.offerIntro(o, lang, t)]) assert.doesNotMatch(s, bad, `${lang}: "${s}"`);
      }
    }
    assert.match(logic.offerLabel(offer(), 'en', en), /^Offer in demo-api · /);
    assert.equal(logic.offerLabel(offer({ createdMs: 0 }), 'es', text.CMP.es), 'Oferta en demo-api');
    assert.equal(logic.offerLabel(offer({ project: '', createdMs: 0 }), 'en', en), 'Offer');
  });
  it('shows only the time for an offer of today, and the day for an older one (never a year: it looks like a title)', () => {
    const made = new Date(2026, 11, 15, 3, 30).getTime();
    const sameDay = new Date(2026, 11, 15, 20, 0).getTime();
    const later = new Date(2026, 11, 17, 8, 0).getTime();
    assert.match(logic.offerWhen(offer({ createdMs: made }), 'en', sameDay), /^3:30\s?AM$/);
    assert.match(logic.offerWhen(offer({ createdMs: made }), 'en', later), /^Dec 15.*3:30\s?AM$/);
    assert.doesNotMatch(logic.offerWhen(offer({ createdMs: made }), 'es', later), /2026/);
  });
  it('uses the name of the result when it is known and the offer has no task', () => {
    assert.equal(logic.offerLabel(offer(), 'en', en, 'date-fix'), 'Offer in demo-api · date-fix');
  });
  it('the dialog line names project, date, candidates and cost', () => {
    const line = logic.offerIntro(offer(), 'en', en);
    assert.match(line, /demo-api/);
    assert.match(line, /^Offer in demo-api · /);
    assert.match(line, /2 candidates/);
    assert.match(line, /\$2\.10/);
    assert.match(logic.offerIntro(offer({ candidates: [{}], estimateUsd: null }), 'es', text.CMP.es), /1 candidato(?!s)/);
    assert.equal(logic.offerIntro(offer({ task: 'Fix the date' }), 'en', en), 'Task: Fix the date');
  });
  it('two offers of the same project are told apart by their date', () => {
    const a = logic.offerLabel(offer(), 'en', en);
    const b = logic.offerLabel(offer({ createdMs: Date.UTC(2026, 11, 14, 16, 5) }), 'en', en);
    assert.notEqual(a, b);
  });
});

describe('why a repository was left out', () => {
  const rep = en.rep as Words;
  const es = text.CMP.es.rep as Words;
  it('a high risk is said as a high risk, never as "below the minimum" (it used to be said of every one)', () => {
    assert.equal(logic.leftOutLine({ name: 'shiny-hooks', trust: 'established', stars: 310, risk: 'high' }, 'emerging', rep), 'shiny-hooks: Established, ★ 310 (high risk in the safety scan)');
    assert.equal(logic.leftOutLine({ name: 'shiny-hooks', trust: 'established', stars: 310, risk: 'high' }, 'emerging', es), 'shiny-hooks: Consolidado, ★ 310 (riesgo alto en el escaneo)');
  });
  it('"below Emerging" only when its trust really is below it', () => {
    assert.equal(logic.leftOutLine({ name: 'tiny-pricing', trust: 'unknown', stars: 3, risk: 'none' }, 'emerging', rep), 'tiny-pricing: Unknown, ★ 3 (below Emerging)');
    assert.equal(logic.leftOutLine({ name: 'old-one', trust: 'stale', stars: 900, risk: 'none' }, 'established', rep), 'old-one: Stale, ★ 900 (below Established)');
    for (const trust of ['official', 'established', 'emerging']) assert.doesNotMatch(logic.leftOutLine({ name: 'x', trust, stars: 5, risk: 'low' }, 'emerging', rep), /below/, trust);
  });
  it('with nothing known it says only the name, and with no minimum it claims none', () => {
    assert.equal(logic.leftOutLine({ name: 'bare', trust: null, stars: null, risk: 'low' }, 'emerging', rep), 'bare');
    assert.equal(logic.leftOutLine({ name: 'x', trust: 'unknown', stars: null, risk: 'low' }, null, rep), 'x: Unknown');
  });
});
