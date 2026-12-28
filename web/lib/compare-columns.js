// @ts-check
// The Compare view, part 3: the result, one column per option (Claude alone first); the rows line up across them.
//  - Pages other people's code produced are shown in <iframe sandbox="">: no scripts, no forms, no access to this page.
import { highlight, money, sorted, takeaway } from '../compare-logic.js';

const MAX_DIFF_LINES = 1500;

export function createColumns(host, S, L, act) {
  const { el } = host;
  const secs = (n) => (n === null ? '–' : host.span(n * 1000));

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
    const pre = el('pre', { class: 'lines', tabindex: '0', role: 'group', 'aria-label': label });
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
        { class: i + 1 === S.attempt ? 'on' : null },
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
    const att = arm.attempts[S.attempt - 1];
    const id = `cmp-col-${index}`;
    const cell = (row, label, ...content) => el('div', { class: 'cell', 'data-row': row }, el('h4', { class: row === 'act' ? 'rowk sr' : 'rowk', text: label }), ...content);
    const n = arm.attempts.length;
    const bn = base?.attempts.length ?? 0;
    const head = el(
      'div',
      { class: 'col-head', 'data-row': 'head' },
      el('h3', { id, class: `arm ${armClass(result, arm.name)}`, text: name }),
      el('span', { class: 'src', text: isBase ? t.nothingInstalled : t[arm.kind] }),
      mark?.arm === arm ? el('span', { class: mark.kind === 'best' ? 'best-tag' : 'best-tag soft', 'data-mark': mark.kind, text: mark.kind === 'best' ? t.bestHere : t.mostPasses }) : null,
      isBase ? null : act.repRow(arm.reputation, { 'data-k': `rep-col-${arm.name}` }),
    );
    const made =
      result.taskKind === 'design'
        ? [pageShot(att, `${name}, ${t.tryOf(S.attempt, maxTry(result))}`, result.readToken), att?.scripts ? el('p', { class: 'note', text: t.scripts }) : null]
        : [diffBox(att, `${name}, ${t.tryOf(S.attempt, maxTry(result))}`), testTable(arm, name)];
    const workedDelta = !isBase && base !== undefined && n === bn && n > 0 && arm.successes !== base.successes ? el('span', { class: `d ${arm.successes > base.successes ? 'up' : 'dn'}`, text: t.vsAlone(arm.successes - base.successes) }) : null;
    const time = arm.meanDurationS;
    const cost = arm.meanCostUsd;
    const why = arm.verdict === 'clear_improvement' ? t.why.clear_improvement(arm.successes, base?.successes ?? 0, n) : t.why[arm.verdict];
    // The strong button is the one the result points to: "Adopt" on the option marked best, or "Keep Claude alone" when
    // none is. A worse option with a strong "Adopt" would say the opposite of the verdict above it.
    const best = mark?.kind === 'best' ? mark.arm : null;
    const action = isBase
      ? host.button(t.keepAlone, () => keepAlone(), { class: best === null ? 'btn prim' : 'btn', k: 'keep-alone' })
      : host.button(t.adopt, () => act.adoptSheet(arm, result), { class: best === arm ? 'btn prim' : 'btn', k: `adopt-${arm.name}`, disabled: arm.blocked, 'aria-label': t.adoptTitle(arm.name) });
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
    act.hide();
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
      S.colScroll = strip.scrollLeft;
      const words = t.colOf(i + 1, cols.length);
      if (status.textContent !== words) status.textContent = words;
      // A button that turns off under the keyboard would drop the focus: it moves to the other arrow.
      const focused = document.activeElement;
      prev.disabled = i === 0;
      next.disabled = i === cols.length - 1;
      if (focused === prev && prev.disabled) next.focus({ preventScroll: true });
      else if (focused === next && next.disabled) prev.focus({ preventScroll: true });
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
    S.attempt = Math.max(1, Math.min(S.attempt, total));
    const mark = highlight(result);
    const [headline, detail, advice] = takeaway(result, t);
    const stepper = el(
      'div',
      { class: 'stepper' },
      host.button('‹', () => stepTry(-1), { class: 'btn small', 'aria-label': t.prevTry, k: 'try-prev', disabled: S.attempt <= 1 }),
      el('span', { class: 'try-now', 'aria-live': 'polite', text: t.tryOf(S.attempt, total) }),
      host.button('›', () => stepTry(1), { class: 'btn small', 'aria-label': t.nextTry, k: 'try-next', disabled: S.attempt >= total }),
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
    S.pendingScroll = strip;
    return el(
      'section',
      { class: `panel${arms.length > 3 ? ' many' : ''}`, 'aria-labelledby': 'cmp-take' },
      el('div', { class: 'take' }, el('p', { id: 'cmp-take' }, el('b', { text: headline })), detail ? el('p', { text: detail }) : null, advice ? el('p', { class: 'advice', text: t.takeAdvice(advice) }) : null, el('p', { class: 'muted small', text: result.taskKind === 'design' ? t.hintDesign(result.repetitions) : t.hintCode(result.repetitions) })),
      el('div', { class: 'cols-bar' }, stepper, nav),
      strip,
    );
  }

  function stepTry(delta) {
    S.attempt += delta;
    host.render();
    // At the first or last try the arrow just used turns off: the keyboard moves to the other one.
    const used = /** @type {HTMLButtonElement | null} */ (document.querySelector(`[data-k="${delta > 0 ? 'try-next' : 'try-prev'}"]`));
    if (used?.disabled) /** @type {HTMLElement | null} */ (document.querySelector(`[data-k="${delta > 0 ? 'try-prev' : 'try-next'}"]`))?.focus({ preventScroll: true });
  }

  return { columns };
}
