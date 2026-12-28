// @ts-check
// The parts of the Compare view that decide what to say, with no page in them, so they can be tested on their own:
// how money is written, which option gets a mark, and the sentence at the top of the result.

/** Money a person can read: 2 decimals from $0.10 up, 3 below it, and "<$0.001" for a trace. */
export function money(n) {
  if (n === 0) return '$0.00';
  if (n < 0.001) return '<$0.001';
  return `$${n.toFixed(n < 0.1 ? 3 : 2)}`;
}

export const rate = (a) => (a.attempts.length === 0 ? null : a.successes / a.attempts.length);

/** Options best first: more tries that worked, then cheaper, Claude alone last on a tie. */
export function sorted(result) {
  return [...result.arms].sort((a, b) => {
    const ra = rate(a) ?? -1;
    const rb = rate(b) ?? -1;
    return rb - ra || (a.meanCostUsd ?? 99) - (b.meanCostUsd ?? 99) || (a.kind === 'baseline' ? 1 : -1);
  });
}

/** An option the numbers can call better than Claude alone, if there is one. */
const clearWinner = (result) => sorted(result).find((a) => a.kind !== 'baseline' && a.verdict === 'clear_improvement');

/**
 * The mark on one column. "best" only for a clear improvement. Without one, "most" goes to the option that worked
 * strictly more often than every other one (a tie gets no mark), and it never says "best".
 */
export function highlight(result) {
  const clear = clearWinner(result);
  if (clear !== undefined) return { arm: clear, kind: 'best' };
  const tried = sorted(result).filter((a) => a.attempts.length > 0 && a.verdict !== 'blocked');
  const [top, next] = tried;
  if (top === undefined || next === undefined || rate(next) === rate(top) || rate(top) === 0) return null;
  return { arm: top, kind: 'most' };
}

/** [headline, detail, the plugin's recommendation or null]; `t` is the words of the current language. */
export function takeaway(result, t) {
  const design = result.taskKind === 'design';
  const base = result.arms.find((a) => a.kind === 'baseline');
  const rec = result.recommendation?.text ?? null;
  const clear = clearWinner(result);
  if (clear !== undefined) {
    const n = clear.attempts.length;
    const p = clear.meanCostUsd !== null && base?.meanCostUsd ? ((clear.meanCostUsd - base.meanCostUsd) / base.meanCostUsd) * 100 : null;
    return [t.takeBest(clear.name, clear.successes, n, p === null ? '' : t.takeCost(Math.round(p))), t.why.clear_improvement(clear.successes, base?.successes ?? 0, n), null];
  }
  const best = sorted(result).find((a) => a.kind !== 'baseline' && a.attempts.length > 0);
  const baseRate = base === undefined ? null : rate(base);
  if (best === undefined || baseRate === null || (rate(best) ?? 0) < baseRate || best.verdict === 'worse') return [t.takeNone, t.takeLook(design), rec];
  const counts = result.arms.map((a) => a.attempts.length).filter((n) => n > 0);
  return [t.takeNoWinner(Math.min(...counts)), t.takeLook(design), rec];
}

// ---------------------------------------------------------------------------------------------------------------
// Reputation of a repository: "★ 1.2k · updated 2 weeks ago · MIT · Established"

/** 999 -> "999", 1234 -> "1.2k", 12500 -> "13k", 1500000 -> "1.5M". */
export function starsText(n) {
  if (n < 1000) return String(n);
  if (n < 10_000) return `${(Math.floor(n / 100) / 10).toString()}k`;
  if (n < 999_500) return `${Math.round(n / 1000)}k`;
  return `${(Math.round(n / 100_000) / 10).toString()}M`;
}

const DAY = 86_400_000;

/** How long ago, in the language's own words ("2 weeks ago", "hace 2 semanas"); `today` for under a day or a date ahead. */
export function agoText(ms, now, lang, today) {
  const days = Math.floor((now - ms) / DAY);
  if (days < 1) return today;
  const format = new Intl.RelativeTimeFormat(lang === 'es' ? 'es' : 'en', { numeric: 'always' });
  if (days < 14) return format.format(-days, 'day');
  if (days < 60) return format.format(-Math.floor(days / 7), 'week');
  if (days < 730) return format.format(-Math.floor(days / 30), 'month');
  return format.format(-Math.floor(days / 365), 'year');
}

/**
 * The parts of the reputation line, in order, each one only when it is known; `w` holds the words of the language
 * (`w.rep`). Returns [] for no reputation at all (older plugin), so nothing is drawn.
 */
function reputationParts(rep, now, lang, w) {
  if (rep === null || rep === undefined) return [];
  const parts = [];
  if (rep.stars !== null) parts.push(`★ ${starsText(rep.stars)}`);
  if (rep.pushedMs !== null) parts.push(w.updated(agoText(rep.pushedMs, now, lang, w.today)));
  if (rep.license !== null) parts.push(rep.license);
  if (parts.length === 0) parts.push(w.noData);
  return parts;
}

export const reputationLine = (rep, now, lang, w) => [...reputationParts(rep, now, lang, w), ...(rep === null || rep === undefined ? [] : [w.trust[rep.trust]])].join(' · ');

// -------------------------------------------------------------------------------------------------------------
// Telling offers apart. The task text is optional (the plugin may keep it out of its log), so an offer is named by its
// task when it has one, and otherwise by its project and the date it was made. Never an empty text, never a "·" or
// a ":" with nothing after it.

const clean = (s) => (typeof s === 'string' ? s.trim() : '');

/** "9:30 AM" for an offer made today, "Dec 14, 4:05 PM" for an older one, in the language of the page; '' when it has no date. */
export function offerWhen(offer, lang, now = Date.now()) {
  if (!Number.isFinite(offer.createdMs) || offer.createdMs <= 0) return '';
  const locale = lang === 'es' ? 'es' : 'en';
  const sameDay = new Date(offer.createdMs).toDateString() === new Date(now).toDateString();
  return new Intl.DateTimeFormat(locale, sameDay ? { timeStyle: 'short' } : { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(offer.createdMs);
}

/** The name of an offer: its task, else "Offer in project · time" (or the name of its result), else the word "Offer". */
export function offerLabel(offer, lang, t, name = '') {
  const task = clean(offer.task);
  if (task !== '') return task;
  const project = clean(offer.project);
  const head = project === '' ? t.offerWord : t.offerIn(project);
  const tail = clean(name) || offerWhen(offer, lang);
  return tail === '' ? head : `${head} · ${tail}`;
}

/** The line under the title of the Compare view: "project · task", or the fallback name (which already has the project). */
export function offerSummary(offer, lang, t, name = '') {
  const task = clean(offer.task);
  if (task === '') return offerLabel(offer, lang, t, name);
  return [clean(offer.project), task].filter((p) => p !== '').join(' · ');
}

/** The first line of the confirmation dialog. With a task: "Task: ...". Without: what the person needs to know it is the right offer. */
export function offerIntro(offer, lang, t) {
  const task = clean(offer.task);
  if (task !== '') return `${t.task}: ${task}`;
  const cost = typeof offer.estimateUsd === 'number' ? t.cost(offer.estimateUsd) : '';
  return [offerLabel(offer, lang, t), t.candidatesN(offer.candidates.length), cost].filter((p) => p !== '').join(' · ');
}

// -------------------------------------------------------------------------------------------------------------
// Why a repository was left out of an offer. "Below Emerging" only when its trust really is below the minimum: one that
// was left out for a high risk in the safety scan says that (it used to be told "below the minimum" even when it was above).

/** The levels of trust, best first (the same order as TRUST_LEVELS in src/shared/compare.ts). */
const TRUST_ORDER = ['official', 'established', 'emerging', 'unknown', 'stale'];

/** "name: Trust, ★ stars (the reason)", with only the parts that are known. */
export function leftOutLine(excluded, minTrust, w) {
  const facts = [excluded.trust === null ? null : w.trust[excluded.trust], excluded.stars === null ? null : `★ ${starsText(excluded.stars)}`].filter((part) => typeof part === 'string' && part !== '');
  const below = excluded.trust !== null && minTrust !== null && TRUST_ORDER.indexOf(excluded.trust) > TRUST_ORDER.indexOf(minTrust);
  const why = excluded.risk === 'high' ? w.leftOutRisk : below ? w.below(w.trust[minTrust]) : null;
  const head = facts.length === 0 ? excluded.name : `${excluded.name}: ${facts.join(', ')}`;
  return why === null ? head : `${head} (${why})`;
}
