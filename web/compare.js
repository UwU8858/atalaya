// @ts-check
// The Compare view: the "found a repository" card, the confirmation before anything is run, the progress, and the
// result (one column per option, Claude alone first; the rows line up so each thing is read from side to side).
//  - Text is set with textContent only (Trusted Types is on). Diffs and everything else from the plugin's files are text.
//  - Pages other people's code produced are shown in <iframe sandbox="">: no scripts, no forms, no access to this page.
//  - The only thing here that spends money is the "run" button of the confirmation dialog.
import { CMP } from './compare-text.js';
import { highlight, money, reputationLine, sorted, starsText, takeaway } from './compare-logic.js';

const MAX_DIFF_LINES = 1500;

export function createCompare(host) {
  const { el, $ } = host;
  const L = () => CMP[host.lang()];
  const secs = (n) => (n === null ? '–' : host.span(n * 1000));

  let summary = /** @type {import('../src/shared/compare.ts').CompareSummary} */ ({ pluginFound: true, canRun: true, busyId: null, offers: [], problem: null, lastError: null, budgetPerRun: null });
  let open = false;
  let sel = null;
  let attempt = 1;
  let colScroll = 0; // where the strip of columns was scrolled to, kept across redraws
  let pendingScroll = null;
  let signature = '';
  const results = new Map(); // offer id -> ResultView | { error }
  const loading = new Set();

  const offers = () => summary.offers;
  const offerById = (id) => offers().find((o) => o.id === id);
  const pending = () => offers().filter((o) => o.status === 'pending');

  // -------------------------------------------------------------------------------------------------------------
  // Reputation: "[Established] ★ 1.2k · updated 2 weeks ago · MIT". The trust level is a word in a tinted pill (never
  // colour alone). Nothing is drawn for a candidate that has no reputation (an older plugin).

  function repRow(rep, extra = {}) {
    if (rep === null || rep === undefined) return null;
    const t = L();
    const w = t.rep;
    const now = Date.now();
    const line = reputationLine(rep, now, host.lang(), w);
    const facts = line.split(' · ').slice(0, -1).join(' · ');
    const hint = [rep.trustReason, rep.repo, rep.ownerType === null ? null : w.owner[rep.ownerType]].filter((x) => typeof x === 'string' && x !== '').join(' · ');
    return el(
      'span',
      { class: 'rep', 'aria-label': `${w.label}: ${line}${rep.installed ? `, ${w.installed}` : ''}`, title: hint === '' ? false : hint, ...extra },
      el('span', { class: `trust trust-${rep.trust}`, text: w.trust[rep.trust] }),
      rep.installed ? el('span', { class: 'trust trust-installed', text: w.installed }) : null,
      el('span', { class: 'rep-facts', text: facts }),
    );
  }

  // -------------------------------------------------------------------------------------------------------------
  // Offer card (in the terminal list)

  function installHelp() {
    const t = L();
    return el(
      'div',
      { class: 'ask-box' },
      el('p', { class: 'ask-title', text: t.noPluginTitle }),
      el('p', { class: 'note', text: t.noPluginText }),
      ...t.noPluginCmd.map((c) => el('code', { text: c })),
    );
  }

  function offerCard(offer) {
    const t = L();
    const item = el('li', { class: 'card offer' });
    const head = el('div', { class: 'row1' }, el('span', { class: 'name', text: offer.task || offer.project }), el('span', { class: 'proj', text: offer.project }));
    item.append(head);
    if (offer.status === 'running') {
      const p = offer.progress;
      item.append(
        el('p', { class: 'line', text: t.running(p?.runsDone ?? 0, p?.runsTotal ?? offer.estimateRuns ?? 0) }),
        el('div', { class: 'acts' }, host.button(t.runningBtn, () => show(offer.id), { class: 'btn prim', k: `offer-follow-${offer.id}` })),
      );
      return item;
    }
    if (offer.status === 'done') {
      item.append(
        el('p', { class: 'line', text: t.seeResult }),
        el('div', { class: 'acts' }, host.button(t.seeResult, () => show(offer.id), { class: 'btn prim', k: `offer-see-${offer.id}` })),
      );
      return item;
    }
    const cost = offer.estimateUsd === null ? '' : ` ${t.cost(offer.estimateUsd)}`;
    const box = el(
      'div',
      { class: 'ask-box' },
      el('p', { class: 'ask-title' }, el('b', { text: t.offerFound(offer.candidates.length) }), ` ${t.offerSee}`, el('b', { class: 'est', text: cost })),
      el(
        'ul',
        { class: 'offer-cands' },
        ...offer.candidates.map((c) => el('li', {}, el('b', { class: 'cand-name', text: c.name }), repRow(c.reputation, { 'data-k': `rep-${offer.id}-${c.name}` }))),
      ),
    );
    item.append(el('div', { class: 'ask' }, box));
    if (offer.status === 'failed') box.append(el('p', { class: 'note bad', text: `${t.failedCard} ${offer.error ?? ''}`.trim() }));
    if (!summary.pluginFound) item.append(installHelp());
    else if (!summary.canRun) box.append(el('p', { class: 'note', text: t.viewOnly }));
    const blocked = !summary.pluginFound || !summary.canRun || summary.busyId !== null;
    item.append(
      el(
        'div',
        { class: 'acts' },
        host.button(offer.status === 'failed' ? t.retry : t.compare, () => confirmRun(offer), { class: 'btn prim', k: `offer-compare-${offer.id}`, disabled: blocked }),
        host.button(t.dismiss, () => dismiss(offer), { class: 'btn', k: `offer-dismiss-${offer.id}`, disabled: !summary.pluginFound || !summary.canRun }),
      ),
    );
    if (summary.busyId !== null && summary.busyId !== offer.id) item.append(el('p', { class: 'note', text: t.otherRunning }));
    return item;
  }

  function renderCards() {
    const box = $('offers');
    // Waiting, running and failed offers, and only the latest finished one (the rest are in the Compare view).
    const finished = offers().filter((o) => o.status === 'done').slice(0, 1);
    const list = [...offers().filter((o) => o.status !== 'done'), ...finished];
    box.replaceChildren(...(list.length === 0 ? [] : [el('ul', { class: 'cards offers-list' }, ...list.map(offerCard))]));
    box.hidden = list.length === 0;
  }

  // -------------------------------------------------------------------------------------------------------------
  // Actions

  async function dismiss(offer) {
    const result = await host.send(`/api/compare/${offer.id}/dismiss`, {});
    if (!result.ok) host.say(result.status === 0 ? L().sendFailed : (result.body.message ?? L().sendFailed));
  }

  const dialog = $('compare-dialog');
  const adoptDialog = $('adopt-dialog');

  function confirmRun(offer) {
    const t = L();
    const riskText = (r) => t.scan[r] ?? r;
    const form = el('form', { method: 'dialog', novalidate: true });
    form.append(
      el('h2', { id: 'compare-title', text: t.confirmTitle }),
      el('p', { class: 'dialog-intro', text: `${t.task}: ${offer.task}` }),
      el(
        'div',
        { class: 'estimate' },
        el('span', { class: 'estimate-k', text: t.confirmCost }),
        el('b', { class: 'estimate-v', text: offer.estimateUsd === null ? '?' : t.cost(offer.estimateUsd) }),
      ),
      el('p', { class: 'note', text: t.confirmRuns(offer.estimateRuns ?? '?', offer.model || '?', offer.repetitions) }),
      el('p', { class: 'note', k: 'confirm-budget', text: summary.budgetPerRun === null ? t.confirmNoCap : t.confirmCap(money(summary.budgetPerRun)) }),
      el('h3', { class: 'sec-title', text: t.confirmTried }),
      el(
        'ul',
        { class: 'cands' },
        el('li', {}, el('span', { class: 'arm arm-0', text: t.claudeAlone }), el('span', { class: 'muted', text: '' })),
        ...offer.candidates.map((c, i) =>
          el(
            'li',
            {},
            el('span', { class: `arm arm-${Math.min(i + 1, 3)}`, text: c.name }),
            el('span', { class: 'muted', text: [t[c.kind], c.source].filter((part) => typeof part === 'string' && part !== '').join(', ') }),
            el('span', { class: `risk risk-${c.risk}`, text: riskText(c.risk) }),
            repRow(c.reputation),
            c.reputation?.trustReason && (c.reputation.trust === 'unknown' || c.reputation.trust === 'stale') ? el('span', { class: 'rep-why', text: c.reputation.trustReason }) : null,
          ),
        ),
      ),
      ...(offer.minTrust === null ? [] : [el('p', { class: 'note', k: 'confirm-min-trust', text: t.rep.minNote(t.rep.trust[offer.minTrust]) })]),
      ...(offer.excluded.length > 0 ? [el('p', { class: 'note', text: t.confirmLeftOut(offer.excluded.length) })] : []),
      ...offer.excluded
        .filter((e) => e.trust !== null && offer.minTrust !== null)
        .map((e) => el('p', { class: 'note left-out', text: t.rep.leftOutTrust(e.name, t.rep.trust[e.trust], e.stars === null ? null : starsText(e.stars), t.rep.trust[offer.minTrust]) })),
      el('p', { class: 'warn', role: 'note', text: t.confirmWarn }),
    );
    const run = el('button', { type: 'submit', class: 'btn prim', k: 'confirm-run', text: offer.estimateUsd === null ? t.confirmRunNoCost : t.confirmRun(offer.estimateUsd) });
    form.append(el('div', { class: 'dialog-actions' }, host.button(t.cancel, () => dialog.close(), { k: 'confirm-cancel' }), run));
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      run.disabled = true;
      const result = await host.send(`/api/compare/${offer.id}/run`, { confirm: true });
      run.disabled = false;
      if (!result.ok) {
        host.say(result.status === 0 ? t.sendFailed : (result.body.message ?? t.sendFailed));
        return;
      }
      dialog.close();
      host.say(t.started);
      show(offer.id);
    });
    dialog.replaceChildren(form);
    dialog.setAttribute('aria-labelledby', 'compare-title');
    dialog.showModal();
    // The safe choice has the focus: Enter does not spend money by accident.
    $('compare-dialog').querySelector('[data-k="confirm-cancel"]')?.focus();
  }

  function adoptSheet(arm, result) {
    const t = L();
    const base = result.arms.find((a) => a.kind === 'baseline');
    const wins = `${t.workedOf(arm.successes, arm.attempts.length)} · ${base ? t.wasAlone(t.workedOf(base.successes, base.attempts.length)) : ''}`;
    const lines = arm.adopt;
    const remove = arm.kind === 'plugin' && lines.length > 0 ? [`/plugin uninstall ${arm.name}`] : [];
    const copy = async (text, btn) => {
      try {
        await navigator.clipboard.writeText(text);
        btn.textContent = t.copied;
      } catch {
        // No clipboard (an insecure context or a denied permission): the line is selected so Ctrl+C works.
        const range = document.createRange();
        range.selectNodeContents(btn.closest('li')?.querySelector('code') ?? btn);
        getSelection()?.removeAllRanges();
        getSelection()?.addRange(range);
      }
    };
    const row = (line) => {
      const btn = el('button', { type: 'button', class: 'btn small', text: t.copy });
      btn.addEventListener('click', () => void copy(line, btn));
      return el('li', {}, el('code', { class: 'cmd', text: line }), btn);
    };
    const body = el('div', { class: 'adopt' });
    body.append(
      el('h2', { id: 'adopt-title', text: t.adoptTitle(arm.name) }),
      el('ul', { class: 'recap' }, el('li', {}, el('span', { text: t.adoptGets }), el('span', { text: wins })), el('li', {}, el('span', { text: t.adoptCosts }), el('span', { text: costDelta(arm, base) }))),
    );
    if (lines.length > 0) {
      body.append(el('p', { class: 'note', text: t.adoptNote }), el('ol', { class: 'steps' }, ...lines.map(row)));
      if (lines.length > 1) {
        const all = el('button', { type: 'button', class: 'btn', text: t.copyAll });
        all.addEventListener('click', () => void copy(lines.join('\n'), all));
        body.append(all);
      }
      body.append(el('p', { class: 'note', text: t.adoptRemove }), el('ol', { class: 'steps' }, ...remove.map(row)));
    } else {
      body.append(el('p', { class: 'note', text: t.adoptNone }));
    }
    body.append(el('p', { class: 'note', text: `${t.scan[arm.risk] ?? arm.risk}. ${t.scanNote}` }));
    body.append(el('div', { class: 'dialog-actions' }, host.button(t.close, () => adoptDialog.close(), { class: 'btn prim', k: 'adopt-close' })));
    adoptDialog.replaceChildren(el('div', { class: 'sheet' }, body));
    adoptDialog.setAttribute('aria-labelledby', 'adopt-title');
    adoptDialog.showModal();
  }

  // -------------------------------------------------------------------------------------------------------------
  // The view

  function show(id) {
    sel = id ?? sel;
    open = true;
    attempt = 1;
    colScroll = 0;
    ensureSelection();
    loadResult();
    host.render();
    $('view-compare').focus({ preventScroll: true });
  }

  function hide() {
    open = false;
    host.render();
  }

  function ensureSelection() {
    if (sel !== null && offerById(sel) !== undefined) return;
    const pick = offers().find((o) => o.status === 'running') ?? offers().find((o) => o.status === 'done') ?? offers().find((o) => o.status === 'pending') ?? offers()[0];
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

  function costDelta(arm, base) {
    const t = L();
    if (arm.meanCostUsd === null || base?.meanCostUsd === null || base === undefined) return '–';
    const d = arm.meanCostUsd - base.meanCostUsd;
    return `${d >= 0 ? '+' : '−'}${money(Math.abs(d))} ${t.dCost.toLowerCase()}`;
  }

  function armClass(result, name) {
    const i = result.arms.findIndex((a) => a.name === name);
    return `arm-${Math.max(0, Math.min(i, 3))}`;
  }

  // -- the columns: Claude alone first, then each candidate; the rows line up across them (CSS subgrid)

  // The address carries only the read-only token of this offer (it works on the artifact route and nowhere else).
  const frameSrc = (art, token) => `${art.url}?csrf=${encodeURIComponent(token ?? '')}`;
  const pct = (value, base) => Math.round(Math.abs((value - base) / base) * 100);

  // The page a try produced, shown at a fixed desktop width and scaled to fit its column.
  function pageShot(att, label, token) {
    const box = el('div', { class: 'shot' });
    if (!att?.entry) {
      box.append(el('p', { class: 'nopage', text: L().noPage }));
      return box;
    }
    const frame = el('iframe', { sandbox: '', title: label, src: frameSrc(att.entry, token), referrerpolicy: 'no-referrer', tabindex: '-1' });
    box.append(frame);
    const fit = () => {
      const width = box.clientWidth < 420 ? 900 : 1280;
      box.style.setProperty('--fw', `${width}px`);
      box.style.setProperty('--fs', String(box.clientWidth / width));
    };
    new ResizeObserver(fit).observe(box);
    return box;
  }

  function diffBox(att, label) {
    const t = L();
    const box = el('div', { class: 'diff' });
    if (att?.diff === null || att?.diff === undefined || att.diff === '') {
      box.append(el('p', { class: 'nopage', text: t.noDiff }));
      return box;
    }
    const lines = att.diff.split('\n');
    const pre = el('pre', { class: 'lines', tabindex: '0', 'aria-label': label });
    for (const line of lines.slice(0, MAX_DIFF_LINES)) {
      const c = line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ') ? 'f' : line.startsWith('@@') ? 'h' : line.startsWith('+') ? 'a' : line.startsWith('-') ? 'd' : '';
      pre.append(el('span', { class: `dl ${c}`, text: line === '' ? ' ' : line }));
    }
    box.append(pre);
    if (lines.length > MAX_DIFF_LINES) box.append(el('p', { class: 'note', text: t.diffMore(lines.length - MAX_DIFF_LINES) }));
    if (att.diffTruncated) box.append(el('p', { class: 'note', text: t.diffCut }));
    return box;
  }

  // The tests of one option, try by try; the try being looked at is marked.
  function testTable(arm, label) {
    const t = L();
    const rows = arm.attempts.map((att, i) => {
      const tests = att.tests;
      const known = tests !== null && tests.passed !== null && tests.total !== null;
      const text = known ? t.passedOf(tests.passed, tests.total) : t.notReported;
      return el(
        'tr',
        { class: i + 1 === attempt ? 'on' : null },
        el('td', { class: 'n', text: String(att.rep ?? i + 1) }),
        el('td', { class: `r ${att.success ? 'ok' : 'no'}` }, el('span', { 'aria-hidden': 'true', text: att.success ? '✓ ' : '✗ ' }), text),
      );
    });
    return el('table', { class: 'tests' }, el('caption', { class: 'sr', text: `${t.testsTitle}: ${label}` }), el('thead', {}, el('tr', {}, el('th', { text: t.colTry }), el('th', { class: 'r', text: t.colTests }))), el('tbody', {}, ...rows));
  }

  // "+23 % slower" next to a number, against Claude alone.
  function versus(value, base, words) {
    if (value === null || base === null || base === undefined || base === 0) return null;
    const d = value - base;
    const p = pct(value, base);
    if (p === 0) return el('span', { class: 'd', text: words.same });
    return el('span', { class: `d ${d > 0 ? 'dn' : 'up'}`, text: `${d > 0 ? '+' : '−'}${p} % ${d > 0 ? words.up : words.down}` });
  }

  function column(result, arm, base, index, mark) {
    const t = L();
    const isBase = arm.kind === 'baseline';
    const name = isBase ? t.claudeAlone : arm.name;
    const att = arm.attempts[attempt - 1];
    const id = `cmp-col-${index}`;
    const cell = (row, label, ...content) => el('div', { class: 'cell', 'data-row': row }, el('h4', { class: row === 'act' ? 'rowk sr' : 'rowk', text: label }), ...content);
    const n = arm.attempts.length;
    const bn = base?.attempts.length ?? 0;
    const head = el(
      'div',
      { class: 'col-head', 'data-row': 'head' },
      el('h3', { id, class: `arm ${armClass(result, arm.name)}`, text: name }),
      el('span', { class: 'src', text: isBase ? t.nothingInstalled : t[arm.kind] }),
      mark?.arm === arm ? el('span', { class: mark.kind === 'best' ? 'best-tag' : 'best-tag soft', text: mark.kind === 'best' ? t.bestHere : t.mostPasses }) : null,
      isBase ? null : repRow(arm.reputation, { 'data-k': `rep-col-${arm.name}` }),
    );
    const made =
      result.taskKind === 'design'
        ? [pageShot(att, `${name}, ${t.tryOf(attempt, maxTry(result))}`, result.readToken), att?.scripts ? el('p', { class: 'note', text: t.scripts }) : null]
        : [diffBox(att, `${name}, ${t.tryOf(attempt, maxTry(result))}`), testTable(arm, name)];
    const workedDelta = !isBase && base !== undefined && n === bn && n > 0 && arm.successes !== base.successes ? el('span', { class: `d ${arm.successes > base.successes ? 'up' : 'dn'}`, text: t.vsAlone(arm.successes - base.successes) }) : null;
    const time = arm.meanDurationS;
    const cost = arm.meanCostUsd;
    const why = arm.verdict === 'clear_improvement' ? t.why.clear_improvement(arm.successes, base?.successes ?? 0, n) : t.why[arm.verdict];
    const action = isBase
      ? host.button(t.keepAlone, () => keepAlone(), { class: 'btn', k: 'keep-alone' })
      : host.button(t.adopt, () => adoptSheet(arm, result), { class: 'btn prim', k: `adopt-${arm.name}`, disabled: arm.blocked, 'aria-label': t.adoptTitle(arm.name) });
    return el(
      'section',
      { class: `col${mark?.arm === arm && mark.kind === 'best' ? ' best' : ''}`, 'aria-labelledby': id },
      head,
      cell('made', t.colMade, ...made),
      cell('worked', t.colWorked, el('b', { text: t.workedOf(arm.successes, n) }), workedDelta),
      cell('time', t.colTime, el('b', { text: secs(time) }), isBase ? null : versus(time, base?.meanDurationS, t.slower)),
      cell('cost', t.colCost, el('b', { text: cost === null ? '–' : money(cost) }), isBase ? null : versus(cost, base?.meanCostUsd, t.pricier)),
      cell('verdict', t.colVerdict, el('span', { class: `verdict v-${arm.verdict}`, text: t.verdict[arm.verdict] }), why ? el('p', { class: 'why', text: why }) : null),
      cell('scan', t.colScan, isBase ? el('span', { text: t.scan.baseline }) : el('span', { class: `risk risk-${arm.risk}`, text: t.scan[arm.risk] ?? arm.risk })),
      cell('act', t.colAction, action),
    );
  }

  const maxTry = (result) => Math.max(1, ...result.arms.map((a) => a.attempts.length));

  function keepAlone() {
    host.say(L().keptAlone);
    hide();
  }

  // Which column is at the left edge of the strip, and the previous / next buttons for people who do not swipe.
  function wireStrip(strip, cols, status, prev, next, dots) {
    const t = L();
    const at = () => {
      if (strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 2) return cols.length - 1;
      let best = 0;
      cols.forEach((c, i) => {
        if (Math.abs(c.offsetLeft - strip.scrollLeft) < Math.abs(cols[best].offsetLeft - strip.scrollLeft)) best = i;
      });
      return best;
    };
    const update = () => {
      if (!strip.isConnected) return; // measured once it is on the page (see renderView)
      const i = at();
      colScroll = strip.scrollLeft;
      status.textContent = t.colOf(i + 1, cols.length);
      prev.disabled = i === 0;
      next.disabled = i === cols.length - 1;
      dots.forEach((d, k) => d.classList.toggle('on', k === i));
    };
    const go = (step) => {
      const i = Math.max(0, Math.min(cols.length - 1, at() + step));
      const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
      strip.scrollTo({ left: cols[i].offsetLeft - cols[0].offsetLeft, behavior: reduce ? 'auto' : 'smooth' });
    };
    strip.addEventListener('scroll', update, { passive: true });
    prev.addEventListener('click', () => go(-1));
    next.addEventListener('click', () => go(1));
  }

  function columns(result) {
    const t = L();
    const base = result.arms.find((a) => a.kind === 'baseline');
    const arms = [...(base ? [base] : []), ...sorted(result).filter((a) => a.kind !== 'baseline')];
    const total = maxTry(result);
    attempt = Math.max(1, Math.min(attempt, total));
    const mark = highlight(result);
    const [headline, detail, advice] = takeaway(result, t);
    const stepper = el(
      'div',
      { class: 'stepper' },
      host.button('‹', () => stepTry(-1), { class: 'btn small', 'aria-label': t.prevTry, k: 'try-prev', disabled: attempt <= 1 }),
      el('span', { class: 'try-now', 'aria-live': 'polite', text: t.tryOf(attempt, total) }),
      host.button('›', () => stepTry(1), { class: 'btn small', 'aria-label': t.nextTry, k: 'try-next', disabled: attempt >= total }),
    );
    const strip = el('div', { class: `cols${arms.length > 3 ? ' many' : ''}`, role: 'region', 'aria-label': t.colsLabel, tabindex: '0' });
    const cols = arms.map((arm, i) => column(result, arm, base, i, mark));
    strip.append(...cols);
    const prev = host.button('‹', () => {}, { class: 'btn small', 'aria-label': t.prevCol, k: 'col-prev' });
    const next = host.button('›', () => {}, { class: 'btn small', 'aria-label': t.nextCol, k: 'col-next' });
    const status = el('span', { class: 'col-now', 'aria-live': 'polite' });
    const dots = arms.map(() => el('i', { 'aria-hidden': 'true' }));
    const nav = el('div', { class: 'col-nav' }, prev, el('span', { class: 'dots', 'aria-hidden': 'true' }, ...dots), status, next);
    wireStrip(strip, cols, status, prev, next, dots);
    pendingScroll = strip;
    return el(
      'section',
      { class: `panel${arms.length > 3 ? ' many' : ''}`, 'aria-labelledby': 'cmp-take' },
      el('div', { class: 'take' }, el('p', { id: 'cmp-take' }, el('b', { text: headline })), detail ? el('p', { text: detail }) : null, advice ? el('p', { class: 'advice', text: t.takeAdvice(advice) }) : null, el('p', { class: 'muted small', text: result.taskKind === 'design' ? t.hintDesign(result.repetitions) : t.hintCode(result.repetitions) })),
      el('div', { class: 'cols-bar' }, stepper, nav),
      strip,
    );
  }

  function stepTry(delta) {
    attempt += delta;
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
    const t = L();
    const card = el('ul', { class: 'cards' }, offerCard(offer));
    return el('section', { class: 'panel' }, el('h3', { class: 'panel-title', text: t.offerFound(offer.candidates.length) }), card);
  }

  function emptyView() {
    const t = L();
    const box = el('div', { class: 'empty' }, el('p', { class: 'empty-title', text: t.emptyTitle }), el('p', { class: 'empty-text', text: t.emptyText }));
    if (!summary.pluginFound) box.append(installHelp());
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
      el('div', {}, el('h2', { id: 'cmp-title', text: t.title }), el('p', { class: 'summary', text: offer ? `${offer.project} · ${offer.task}` : '' })),
      el(
        'div',
        { class: 'tools' },
        pickerOffers.length > 1
          ? el(
              'label',
              { class: 'lang' },
              el('span', { class: 'sr', text: t.pick }),
              (() => {
                const select = el('select', { k: 'cmp-pick' }, ...pickerOffers.map((o) => el('option', { value: o.id, text: `${o.project}: ${o.task.slice(0, 40)}`, selected: o.id === sel })));
                select.addEventListener('change', () => show(select.value));
                return select;
              })(),
            )
          : null,
        host.button(t.back, hide, { class: 'btn', k: 'cmp-back' }),
      ),
    );
    const parts = [head];
    if (summary.problem !== null) parts.push(el('p', { class: 'note warnbar', text: t.problem[summary.problem] }));
    if (summary.lastError !== null) parts.push(el('p', { class: 'note warnbar', role: 'alert', text: `${t.lastErrorTitle}: ${summary.lastError.message}` }));
    if (offer === undefined) parts.push(emptyView());
    else if (offer.status === 'running') parts.push(runningView(offer));
    else if (offer.status === 'done') {
      const result = results.get(offer.id);
      if (result === undefined) parts.push(el('p', { class: 'muted', text: '…' }));
      else if ('error' in result) parts.push(el('p', { class: 'note warnbar', text: t.resultError[result.error] ?? t.resultError.broken }));
      else {
        parts.push(el('p', { class: 'muted result-line', text: `${result.name} · ${t.triesIn(result.arms.reduce((n, a) => n + a.attempts.length, 0))} · ${host.span(result.totalDurationS * 1000)} · ${money(result.totalCostUsd)}${result.simulated ? ` · ${t.demoNote}` : ''}` }));
        parts.push(columns(result));
      }
    } else parts.push(pendingView(offer));
    view.replaceChildren(...parts);
    if (pendingScroll !== null) {
      pendingScroll.scrollLeft = colScroll;
      pendingScroll.dispatchEvent(new Event('scroll'));
      pendingScroll = null;
    }
  }

  // -------------------------------------------------------------------------------------------------------------
  // Called by the page

  function render() {
    const t = L();
    const waiting = pending().length;
    const running = summary.busyId !== null || offers().some((o) => o.status === 'running');
    const nav = $('compare-btn');
    const badge = $('compare-badge');
    badge.hidden = waiting === 0 && !running;
    badge.textContent = waiting > 0 ? String(waiting) : '';
    badge.dataset.running = running ? 'yes' : 'no';
    nav.setAttribute('aria-label', `${t.nav}${waiting > 0 ? `, ${t.navWaiting(waiting)}` : ''}`);
    nav.setAttribute('aria-pressed', open ? 'true' : 'false');
    $('view-terminals').hidden = open;
    $('view-compare').hidden = !open;
    renderCards();
    if (!open) return;
    ensureSelection();
    void loadResult();
    const offer = sel === null ? undefined : offerById(sel);
    const sig = JSON.stringify([host.lang(), sel, attempt, summary.pluginFound, summary.canRun, summary.busyId, summary.problem, summary.lastError, summary.offers.map((o) => [o.id, o.status, o.resultsReady]), offer?.status === 'running' ? offer.progress : null, offer && results.has(offer.id)]);
    if (sig === signature) return;
    signature = sig;
    host.keepingFocus(renderView);
  }

  $('compare-btn').addEventListener('click', () => (open ? hide() : show(null)));
  dialog.addEventListener('close', () => {
    dialog.replaceChildren();
  });
  adoptDialog.addEventListener('close', () => {
    adoptDialog.replaceChildren();
  });

  return {
    setSummary(next) {
      const wasRunning = summary.busyId;
      summary = next;
      // A run that ended: its results are new.
      if (wasRunning !== null && next.busyId === null) results.delete(wasRunning);
      for (const id of [...results.keys()]) if (offerById(id)?.status !== 'done') results.delete(id);
      host.render();
    },
    render,
    isOpen: () => open,
    hasCards: () => offers().length > 0,
  };
}
