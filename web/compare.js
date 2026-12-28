// @ts-check
// The Compare view (behind the Compare button, whose badge counts the offers waiting for a yes): the "found a repository" card, the confirmation before anything is run, the progress, and the
// result (one column per option, Claude alone first; the rows line up so each thing is read from side to side).
//  - Text is set with textContent only (Trusted Types is on). Diffs and everything else from the plugin's files are text.
//  - Pages other people's code produced are shown in <iframe sandbox="">: no scripts, no forms, no access to this page.
//  - The only thing here that spends money is the "run" button of the confirmation dialog.
import { CMP } from './compare-text.js';
import { money, offerLabel, offerSummary, offerWhen } from './compare-logic.js';
import { createList } from './lib/compare-list.js';
import { createDialogs } from './lib/compare-dialog.js';
import { createColumns } from './lib/compare-columns.js';

export function createCompare(host) {
  const { el, $ } = host;
  const L = () => CMP[host.lang()];

  // What the parts of the view share.
  const S = { summary: /** @type {import('../src/shared/compare.ts').CompareSummary} */ ({ pluginFound: true, canRun: true, busyId: null, offers: [], problem: null, lastError: null, budgetPerRun: null }), attempt: 1, colScroll: 0 /* where the strip of columns was scrolled to, kept across redraws */, pendingScroll: /** @type {HTMLElement | null} */ (null) };
  let open = false;
  let sel = null;
  let signature = '';
  const results = new Map(); // offer id -> ResultView | { error }
  const loading = new Set();

  const offers = () => S.summary.offers;
  const offerById = (id) => offers().find((o) => o.id === id);
  // The name the plugin gave the result, once it is loaded: a fallback to name an offer that has no task.
  const nameOf = (o) => {
    const r = results.get(o.id);
    return r !== undefined && !('error' in r) ? (r.name ?? '') : '';
  };
  // The text of one choice in the picker. Two offers with the same words (the same task tried twice) get their date added.
  // A long task is cut at the end of a word, and says so with "…".
  const short = (text, max) => {
    if (text.length <= max) return text;
    const cut = text.slice(0, max);
    const space = cut.lastIndexOf(' ');
    return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s.,;:]+$/, '')}…`;
  };
  const pickBase = (o) => (o.task.trim() === '' ? offerLabel(o, host.lang(), L(), nameOf(o)) : `${o.project}: ${short(o.task.trim(), 48)}`);
  const pickLabel = (o) => {
    const base = pickBase(o);
    const twin = offers().some((x) => x.id !== o.id && pickBase(x) === base);
    const when = offerWhen(o, host.lang());
    return twin && when !== '' && !base.includes(when) ? `${base} · ${when}` : base;
  };
  const pending = () => offers().filter((o) => o.status === 'pending');


  // The other parts reach each other through this (filled in just below).
  const act = /** @type {any} */ ({ show: (id) => show(id), hide: () => hide() });
  const list = createList(host, S, L, act);
  const dialogs = createDialogs(host, S, L, act);
  const cols = createColumns(host, S, L, act);
  Object.assign(act, { repRow: list.repRow, confirmRun: dialogs.confirmRun, adoptSheet: dialogs.adoptSheet, dismiss: list.dismiss });
  const { installHelp, offerCard } = list;

  // -------------------------------------------------------------------------------------------------------------
  // The view

  /** Opens the view on an offer. The keyboard goes to the view, except when another offer was picked in its own picker:
   * there it stays, so the arrow keys keep moving through the offers. */
  function show(id, { focus = true } = {}) {
    sel = id ?? sel;
    open = true;
    S.attempt = 1;
    S.colScroll = 0;
    ensureSelection();
    loadResult();
    host.render();
    if (focus) $('view-compare').focus({ preventScroll: true });
  }

  function hide() {
    // The view goes away: when the keyboard was inside it, focus goes to the button that opens it, not to the top of the page.
    const inside = $('view-compare').contains(document.activeElement);
    open = false;
    host.render();
    if (inside) $('compare-btn').focus({ preventScroll: true });
  }

  function ensureSelection() {
    if (sel !== null && offerById(sel) !== undefined) return;
    const pick = offers().find((o) => o.status === 'running') ?? offers().find((o) => o.status === 'pending') ?? offers().find((o) => o.status === 'done') ?? offers()[0];
    sel = pick?.id ?? null;
  }

  async function loadResult() {
    const offer = sel === null ? undefined : offerById(sel);
    if (offer === undefined || !offer.resultsReady || results.has(offer.id) || loading.has(offer.id)) return;
    loading.add(offer.id);
    try {
      const response = await host.get(`/api/compare/${offer.id}/result`);
      const body = await response.json().catch(() => ({ error: 'broken' }));
      results.set(offer.id, response.ok ? body : { error: body.error ?? 'broken' });
    } catch {
      results.set(offer.id, { error: 'broken' });
    } finally {
      loading.delete(offer.id);
    }
    host.render();
  }


  // -- running

  function runningView(offer) {
    const t = L();
    const p = offer.progress;
    const total = p?.runsTotal ?? offer.estimateRuns ?? 0;
    const arms = [t.claudeAlone, ...offer.candidates.map((c) => c.name)];
    const real = ['baseline', ...offer.candidates.map((c) => c.name)];
    const lanes = arms.map((label, i) => {
      const runs = (p?.runs ?? []).filter((r) => r.arm === real[i]);
      const per = Math.max(1, offer.repetitions);
      const track = el('div', { class: 'track', role: 'img', 'aria-label': `${label}: ${t.workedOf(runs.filter((r) => r.success === true).length, runs.length)}` });
      runs.forEach((r, k) => {
        const seg = el('i', { class: `tseg ${r.status === 'error' ? 'no' : r.success ? 'ok' : 'no'}` });
        seg.style.left = `${(k / per) * 100}%`;
        seg.style.width = `${100 / per - 1.5}%`;
        track.append(seg);
      });
      if (p?.current?.arm === real[i]) {
        const seg = el('i', { class: 'tseg go' });
        seg.style.left = `${(runs.length / per) * 100}%`;
        seg.style.width = `${100 / per - 1.5}%`;
        track.append(seg);
      }
      const cost = runs.reduce((s, r) => s + (r.costUsd ?? 0), 0);
      return el('div', { class: 'lane2' }, el('span', { class: `arm arm-${Math.min(i, 3)}`, text: label }), track, el('span', { class: 'muted', text: `${t.workedOf(runs.filter((r) => r.success === true).length, runs.length)} · ${money(cost)}` }));
    });
    return el(
      'section',
      { class: 'panel' },
      el('div', { class: 'row1' }, el('h3', { class: 'panel-title', text: t.runningTitle(total) }), el('span', { class: 'pill working ml', text: t.runningOf(p?.runsDone ?? 0, total) })),
      el('p', { class: 'muted', text: t.runningNote }),
      el('div', { class: 'lanes2', 'aria-live': 'off' }, ...lanes),
      el('p', { class: 'muted small', text: `${p ? t.spent(p.costUsdSoFar) : t.next} · ${p ? host.span(p.elapsedS * 1000) : ''}`.replace(/ · $/, '') }),
    );
  }

  function pendingView(offer) {
    const card = el('ul', { class: 'cards' }, offerCard(offer));
    return el('section', { class: 'panel' }, card);
  }

  function emptyView() {
    const t = L();
    const box = el('div', { class: 'empty' }, el('p', { class: 'empty-title', text: t.emptyTitle }), el('p', { class: 'empty-text', text: t.emptyText }));
    if (!S.summary.pluginFound) box.append(installHelp());
    return box;
  }

  function renderView() {
    const t = L();
    const view = $('view-compare');
    ensureSelection();
    const offer = sel === null ? undefined : offerById(sel);
    const pickerOffers = offers();
    const head = el(
      'header',
      { class: 'cmp-top' },
      // The page's own title says "Compare"; this one names the region for a screen reader and is not repeated in sight.
      el('div', {}, el('h2', { id: 'cmp-title', class: 'sr', text: t.title }), el('p', { class: 'summary', text: offer ? offerSummary(offer, host.lang(), t, nameOf(offer)) : '' })),
      el(
        'div',
        { class: 'tools' },
        pickerOffers.length > 1
          ? el(
              'label',
              { class: 'lang' },
              el('span', { class: 'sr', text: t.pick }),
              (() => {
                const select = el('select', { k: 'cmp-pick' }, ...pickerOffers.map((o) => el('option', { value: o.id, text: pickLabel(o), selected: o.id === sel })));
                select.addEventListener('change', () => show(select.value, { focus: false }));
                return select;
              })(),
            )
          : null,
        host.button(t.back, hide, { class: 'btn', k: 'cmp-back' }),
      ),
    );
    const parts = [head];
    if (S.summary.problem !== null) parts.push(el('p', { class: 'note warnbar', text: t.problem[S.summary.problem] }));
    if (S.summary.lastError !== null) parts.push(el('p', { class: 'note warnbar', role: 'alert', text: `${t.lastErrorTitle}: ${S.summary.lastError.message}` }));
    if (offer === undefined) parts.push(emptyView());
    else if (offer.status === 'running') parts.push(runningView(offer));
    else if (offer.status === 'done') {
      const result = results.get(offer.id);
      if (result === undefined) parts.push(el('p', { class: 'muted', text: '…' }));
      else if ('error' in result) parts.push(el('p', { class: 'note warnbar', text: t.resultError[result.error] ?? t.resultError.broken }));
      else {
        const line = [result.name, t.triesIn(result.arms.reduce((n, a) => n + a.attempts.length, 0)), host.span(result.totalDurationS * 1000), money(result.totalCostUsd), result.simulated ? t.demoNote : ''].filter((x) => typeof x === 'string' && x.trim() !== '');
        parts.push(el('p', { class: 'muted result-line', text: line.join(' · ') }));
        parts.push(cols.columns(result));
      }
    } else parts.push(pendingView(offer));
    view.replaceChildren(...parts);
    if (S.pendingScroll !== null) {
      S.pendingScroll.scrollLeft = S.colScroll;
      S.pendingScroll.dispatchEvent(new Event('scroll'));
      S.pendingScroll = null;
    }
  }

  // -------------------------------------------------------------------------------------------------------------
  // Called by the page

  function render() {
    const t = L();
    const waiting = pending().length;
    const running = S.summary.busyId !== null || offers().some((o) => o.status === 'running');
    const nav = $('compare-btn');
    const badge = $('compare-badge');
    badge.hidden = waiting === 0 && !running;
    badge.textContent = waiting > 0 ? String(waiting) : '';
    badge.dataset.running = running ? 'yes' : 'no';
    // Its name starts with what it shows ("Compare 2"): what voice control needs.
    nav.setAttribute('aria-label', waiting > 0 ? `${t.nav} ${t.navWaiting(waiting)}` : t.nav);
    nav.setAttribute('aria-pressed', open ? 'true' : 'false');
    $('view-terminals').hidden = open;
    $('view-compare').hidden = !open;
    if (!open) return;
    ensureSelection();
    void loadResult();
    const offer = sel === null ? undefined : offerById(sel);
    const sig = JSON.stringify([host.lang(), sel, S.attempt, S.summary.pluginFound, S.summary.canRun, S.summary.busyId, S.summary.problem, S.summary.lastError, S.summary.offers.map((o) => [o.id, o.status, o.resultsReady]), offer?.status === 'running' ? offer.progress : null, offer && results.has(offer.id)]);
    if (sig === signature) return;
    signature = sig;
    host.keepingFocus(renderView);
  }

  $('compare-btn').addEventListener('click', () => (open ? hide() : show(null)));

  return {
    setSummary(next) {
      const wasRunning = S.summary.busyId;
      S.summary = next;
      // A run that ended: its results are new.
      if (wasRunning !== null && next.busyId === null) results.delete(wasRunning);
      for (const id of [...results.keys()]) if (offerById(id)?.status !== 'done') results.delete(id);
      host.render();
    },
    render,
    isOpen: () => open,
  };
}
