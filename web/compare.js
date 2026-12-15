// The Compare view: the "found a repository" card, the confirmation before anything is run, the progress, and the
// result (a scoreboard on top; below it Claude alone as "before" and each candidate as an "after" tab).
//  - Text is set with textContent only (Trusted Types is on). Diffs and everything else from the plugin's files are text.
//  - Pages other people's code produced are shown in <iframe sandbox="">: no scripts, no forms, no access to this page.
//  - The only thing here that spends money is the "run" button of the confirmation dialog.
import { CMP } from './compare-text.js';

const SLIDER_STEP = 2;
const SLIDER_BIG = 10;
const MAX_DIFF_LINES = 1500;

export function createCompare(host) {
  const { el, $ } = host;
  const L = () => CMP[host.lang()];
  const money = (n) => `$${n.toFixed(2)}`;
  const secs = (n) => (n === null ? '–' : host.span(n * 1000));

  let summary = { pluginFound: true, canRun: true, busyId: null, offers: [], problem: null, lastError: null };
  let open = false;
  let sel = null;
  let armName = null;
  let attempt = 1;
  let slider = 50;
  let signature = '';
  const results = new Map(); // offer id -> ResultView | { error }
  const loading = new Set();

  const offers = () => summary.offers;
  const offerById = (id) => offers().find((o) => o.id === id);
  const pending = () => offers().filter((o) => o.status === 'pending');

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
      el('p', { class: 'note', text: offer.candidates.map((c) => c.name).join(', ') }),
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
            el('span', { class: 'muted', text: `${t[c.kind]}${c.source ? `, ${c.source}` : ''}` }),
            el('span', { class: `risk risk-${c.risk}`, text: riskText(c.risk) }),
          ),
        ),
      ),
      offer.excluded.length > 0 ? el('p', { class: 'note', text: t.confirmLeftOut(offer.excluded.length) }) : null,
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
      body.append(el('p', { class: 'note', text: t.adoptNone }), el('code', { class: 'cmd', text: offerUrl(arm, result) }));
    }
    body.append(el('p', { class: 'note', text: `${t.scan[arm.risk] ?? arm.risk}. ${t.scanNote}` }));
    body.append(el('div', { class: 'dialog-actions' }, host.button(t.close, () => adoptDialog.close(), { class: 'btn prim', k: 'adopt-close' })));
    adoptDialog.replaceChildren(el('div', { class: 'sheet' }, body));
    adoptDialog.setAttribute('aria-labelledby', 'adopt-title');
    adoptDialog.showModal();
  }

  function offerUrl(arm, result) {
    const offer = offerById(result.offerId);
    return offer?.candidates.find((c) => c.name === arm.name)?.url || arm.name;
  }

  // -------------------------------------------------------------------------------------------------------------
  // The view

  function show(id) {
    sel = id ?? sel;
    open = true;
    armName = null;
    attempt = 1;
    slider = 50;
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

  function sorted(result) {
    return [...result.arms].sort((a, b) => {
      const ra = a.attempts.length === 0 ? -1 : a.successes / a.attempts.length;
      const rb = b.attempts.length === 0 ? -1 : b.successes / b.attempts.length;
      return rb - ra || (a.meanCostUsd ?? 99) - (b.meanCostUsd ?? 99) || (a.kind === 'baseline' ? 1 : -1);
    });
  }

  function armClass(result, name) {
    const i = result.arms.findIndex((a) => a.name === name);
    return `arm-${Math.max(0, Math.min(i, 3))}`;
  }

  function scoreboard(result) {
    const t = L();
    const rows = sorted(result).map((arm, rank) => {
      const n = arm.attempts.length;
      const share = n === 0 ? 0 : (arm.successes / n) * 100;
      const bar = el('span', { class: 'bar-track', 'aria-hidden': 'true' }, el('i', { class: 'bar-fill' }));
      bar.firstChild.style.width = `${share}%`;
      const isBase = arm.kind === 'baseline';
      const name = isBase ? t.claudeAlone : arm.name;
      const chosen = !isBase && arm.name === armName;
      const label = isBase
        ? el('span', { class: `arm ${armClass(result, arm.name)}`, text: name })
        : el('button', { type: 'button', class: `arm-btn arm ${armClass(result, arm.name)}`, k: `score-${arm.name}`, 'aria-pressed': chosen ? 'true' : 'false', on: { click: () => pickArm(arm.name) }, text: name });
      return el(
        'tr',
        { class: chosen ? 'on' : null },
        el('td', { class: 'opt-cell' }, el('span', { class: 'rank', text: String(rank + 1) }), label, isBase ? null : el('small', { class: 'muted', text: ` ${t[arm.kind]}` }), el('small', { class: 'only-narrow muted', text: isBase ? t.scan.baseline : (t.scan[arm.risk] ?? arm.risk) })),
        el('td', {}, bar, el('span', { class: 'num', text: t.workedOf(arm.successes, n) })),
        el('td', { class: 'hide-narrow', text: secs(arm.meanDurationS) }),
        el('td', { class: 'hide-narrow', text: arm.meanCostUsd === null ? '–' : money(arm.meanCostUsd) }),
        el('td', {}, el('span', { class: `verdict v-${arm.verdict}`, text: t.verdict[arm.verdict] })),
        el('td', { class: 'scan hide-narrow', text: isBase ? t.scan.baseline : (t.scan[arm.risk] ?? arm.risk) }),
      );
    });
    return el(
      'section',
      { class: 'panel', 'aria-labelledby': 'score-title' },
      el('div', { class: 'row1' }, el('h3', { id: 'score-title', class: 'panel-title', text: t.scoreboard }), el('span', { class: 'muted small', text: result.taskKind === 'design' ? t.hintDesign(result.repetitions) : t.hintCode(result.repetitions) })),
      el(
        'div',
        { class: 'table-wrap' },
        el(
          'table',
          { class: 'score' },
          el('thead', {}, el('tr', {}, el('th', { text: t.colOption }), el('th', { text: t.colWorked }), el('th', { class: 'hide-narrow', text: t.colTime }), el('th', { class: 'hide-narrow', text: t.colCost }), el('th', { text: t.colVerdict }), el('th', { class: 'hide-narrow', text: t.colScan }))),
          el('tbody', {}, ...rows),
        ),
      ),
    );
  }

  function pickArm(name) {
    armName = name;
    attempt = 1;
    host.render();
  }

  // -- before and after

  const frameSrc = (art) => `${art.url}?csrf=${encodeURIComponent(host.csrf())}`;

  function pageLayer(att, label, kind) {
    const layer = el('div', { class: `layer ${kind}` });
    if (att?.entry) layer.append(el('iframe', { sandbox: '', title: label, src: frameSrc(att.entry), referrerpolicy: 'no-referrer', tabindex: '-1' }));
    else layer.append(el('p', { class: 'nopage', text: L().noPage }));
    return layer;
  }

  function clampSlider(v) {
    return Math.max(0, Math.min(100, v));
  }

  function slidingStage(beforeAtt, afterAtt, afterName) {
    const t = L();
    const before = pageLayer(beforeAtt, t.before, 'before');
    const after = pageLayer(afterAtt, t.after(afterName), 'after');
    const handle = el('div', { class: 'handle', role: 'slider', tabindex: '0', 'aria-label': t.slider, 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-orientation': 'horizontal', k: 'slider' });
    handle.append(el('span', { class: 'knob', 'aria-hidden': 'true', text: '‹ ›' }));
    const stage = el('div', { class: 'stage' }, before, after, handle, el('span', { class: 'tag l', text: t.before }), el('span', { class: 'tag r', text: t.after(afterName) }));
    const apply = () => {
      after.style.clipPath = `inset(0 0 0 ${slider}%)`;
      handle.style.left = `${slider}%`;
      handle.setAttribute('aria-valuenow', String(Math.round(slider)));
      handle.setAttribute('aria-valuetext', t.sliderValue(slider));
    };
    apply();
    const move = (event) => {
      const box = stage.getBoundingClientRect();
      slider = clampSlider(((event.clientX - box.left) / box.width) * 100);
      apply();
    };
    let dragging = false;
    stage.addEventListener('pointerdown', (event) => {
      dragging = true;
      stage.setPointerCapture(event.pointerId);
      handle.focus({ preventScroll: true });
      move(event);
    });
    stage.addEventListener('pointermove', (event) => {
      if (dragging) move(event);
    });
    const stop = () => {
      dragging = false;
    };
    stage.addEventListener('pointerup', stop);
    stage.addEventListener('pointercancel', stop);
    handle.addEventListener('keydown', (event) => {
      const step = event.shiftKey ? SLIDER_BIG : SLIDER_STEP;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') slider = clampSlider(slider - step);
      else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') slider = clampSlider(slider + step);
      else if (event.key === 'Home') slider = 0;
      else if (event.key === 'End') slider = 100;
      else return;
      event.preventDefault();
      apply();
    });
    return stage;
  }

  function diffBox(att, label, side) {
    const t = L();
    const box = el('div', { class: `diff ${side}` }, el('p', { class: 'diff-head', text: label }));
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

  function testTable(base, cand) {
    const t = L();
    const count = Math.max(base.attempts.length, cand.attempts.length);
    const cell = (att) => {
      if (att === undefined) return el('td', { class: 'r', text: '–' });
      const tests = att.tests;
      const known = tests !== null && tests.passed !== null && tests.total !== null;
      const text = known ? t.passedOf(tests.passed, tests.total) : t.notReported;
      return el('td', { class: `r ${att.success ? 'ok' : 'no'}` }, el('span', { 'aria-hidden': 'true', text: att.success ? '✓ ' : '✗ ' }), text);
    };
    const rows = [];
    for (let i = 0; i < count; i++) {
      rows.push(el('tr', { class: i + 1 === attempt ? 'on' : null }, el('td', { class: 'n', text: String(base.attempts[i]?.rep ?? cand.attempts[i]?.rep ?? i + 1) }), cell(base.attempts[i]), cell(cand.attempts[i])));
    }
    return el(
      'table',
      { class: 'tests' },
      el('caption', { class: 'sr', text: t.testsTitle }),
      el('thead', {}, el('tr', {}, el('th', { text: t.colTry }), el('th', { class: 'r', text: t.claudeAlone }), el('th', { class: 'r', text: cand.name }))),
      el('tbody', {}, ...rows),
    );
  }

  function side(base, cand, result) {
    const t = L();
    const nb = base?.attempts.length ?? 0;
    const nc = cand.attempts.length;
    const delta = (key, value, cls, was) => el('div', { class: 'delta' }, el('span', { class: 'k', text: key }), el('span', { class: `v ${cls}`, text: value }), el('span', { class: 'was', text: was }));
    const rows = [delta(t.dWorked, t.workedOf(cand.successes, nc), base !== undefined && cand.successes / Math.max(nc, 1) > base.successes / Math.max(nb, 1) ? 'up' : '', base ? t.wasAlone(t.workedOf(base.successes, nb)) : '')];
    if (base !== undefined && cand.meanDurationS !== null && base.meanDurationS !== null) {
      const d = cand.meanDurationS - base.meanDurationS;
      rows.push(delta(t.dTime, `${d >= 0 ? '+' : '−'}${host.span(Math.abs(d) * 1000)}`, d > 0 ? 'dn' : 'up', t.secPerTry(secs(cand.meanDurationS), secs(base.meanDurationS))));
    }
    if (base !== undefined && cand.meanCostUsd !== null && base.meanCostUsd !== null) {
      const d = cand.meanCostUsd - base.meanCostUsd;
      rows.push(delta(t.dCost, `${d >= 0 ? '+' : '−'}${money(Math.abs(d))}`, d > 0 ? 'dn' : 'up', t.secPerTry(money(cand.meanCostUsd), money(base.meanCostUsd))));
    }
    const why = cand.verdict === 'clear_improvement' ? t.why.clear_improvement(cand.successes, base?.successes ?? 0, nc) : t.why[cand.verdict];
    return el(
      'aside',
      { class: 'panel side' },
      el('h3', { class: 'panel-title', text: t.sideTitle(cand.name) }),
      el('div', {}, ...rows),
      el('div', {}, el('span', { class: `verdict v-${cand.verdict}`, text: t.verdict[cand.verdict] }), el('p', { class: 'why', text: why })),
      el('p', { class: 'scan-line' }, el('b', { text: t.scan[cand.risk] ?? cand.risk }), `. ${t.scanNote}`),
      host.button(t.adopt, () => adoptSheet(cand, result), { class: 'btn prim', k: 'adopt', disabled: cand.blocked }),
    );
  }

  function beforeAfter(result) {
    const t = L();
    const base = result.arms.find((a) => a.kind === 'baseline');
    const cands = result.arms.filter((a) => a.kind !== 'baseline');
    if (cands.length === 0) return null;
    if (armName === null || !cands.some((a) => a.name === armName)) armName = sorted(result).find((a) => a.kind !== 'baseline')?.name ?? cands[0].name;
    const cand = cands.find((a) => a.name === armName);
    const maxTry = Math.max(base?.attempts.length ?? 0, cand.attempts.length, 1);
    attempt = Math.max(1, Math.min(attempt, maxTry));
    const att = (arm) => arm?.attempts[attempt - 1];
    const tabs = el('div', { class: 'tabs', role: 'tablist', 'aria-label': t.tabs });
    tabs.append(el('span', { class: 'arm arm-0', text: t.claudeAlone }), el('span', { class: 'vs', text: t.comparedWith }));
    for (const arm of cands) {
      const on = arm.name === armName;
      const tab = el(
        'button',
        { type: 'button', role: 'tab', class: `tab${on ? ' on' : ''}`, 'aria-selected': on ? 'true' : 'false', tabindex: on ? '0' : '-1', k: `tab-${arm.name}`, on: { click: () => pickArm(arm.name) } },
        el('span', { class: `dot-arm ${armClass(result, arm.name)}`, 'aria-hidden': 'true' }),
        el('span', { text: arm.name }),
        el('small', { text: t.workedOf(arm.successes, arm.attempts.length) }),
      );
      tabs.append(tab);
    }
    tabs.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
      const i = cands.findIndex((a) => a.name === armName);
      const next = cands[(i + (event.key === 'ArrowRight' ? 1 : cands.length - 1)) % cands.length];
      event.preventDefault();
      pickArm(next.name);
    });
    const stepper = el(
      'div',
      { class: 'stepper' },
      host.button('‹', () => stepTry(-1), { class: 'btn small', 'aria-label': t.prevTry, k: 'try-prev', disabled: attempt <= 1 }),
      el('span', { class: 'try-now', 'aria-live': 'polite', text: t.tryOf(attempt, maxTry) }),
      host.button('›', () => stepTry(1), { class: 'btn small', 'aria-label': t.nextTry, k: 'try-next', disabled: attempt >= maxTry }),
    );
    const head = el('div', { class: 'ba-head' }, tabs, stepper);
    let stage;
    if (result.taskKind === 'design') {
      stage = el('div', {}, slidingStage(att(base), att(cand), cand.name), el('p', { class: 'muted small', text: t.sliderHelp }));
      if (att(cand)?.scripts || att(base)?.scripts) stage.append(el('p', { class: 'note', text: t.scripts }));
    } else {
      stage = el('div', {}, el('div', { class: 'split' }, diffBox(att(base), t.before, 'l'), diffBox(att(cand), t.after(cand.name), 'r')), testTable(base ?? { attempts: [] }, cand));
    }
    return el('div', { class: 'cmp' }, el('div', { class: 'panel' }, head, stage), side(base, cand, result));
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
        parts.push(scoreboard(result));
        const ba = beforeAfter(result);
        if (ba !== null) parts.push(ba);
      }
    } else parts.push(pendingView(offer));
    view.replaceChildren(...parts);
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
    const sig = JSON.stringify([host.lang(), sel, armName, attempt, summary.pluginFound, summary.canRun, summary.busyId, summary.problem, summary.lastError, summary.offers.map((o) => [o.id, o.status, o.resultsReady]), offer?.status === 'running' ? offer.progress : null, offer && results.has(offer.id)]);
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
