// @ts-check
// The Compare view, part 2: the two dialogs. One asks before anything is run (the only thing that spends money), the other
// shows what to type to adopt an option.
import { leftOutLine, money, offerIntro } from '../compare-logic.js';

export function createDialogs(host, S, L, act) {
  const { el, $ } = host;

  const dialog = $('compare-dialog');
  const adoptDialog = $('adopt-dialog');

  function confirmRun(offer) {
    const t = L();
    const riskText = (r) => t.scan[r] ?? r;
    const form = el('form', { method: 'dialog', novalidate: true });
    form.append(
      el('h2', { id: 'compare-title', text: t.confirmTitle }),
      el('p', { class: 'dialog-intro', text: offerIntro(offer, host.lang(), t) }),
      el(
        'div',
        { class: 'estimate' },
        el('span', { class: 'estimate-k', text: t.confirmCost }),
        el('b', { class: 'estimate-v', text: offer.estimateUsd === null ? '?' : t.cost(offer.estimateUsd) }),
      ),
      // What running means comes right under the cost, before the list: on a laptop or a phone the end of the dialog is
      // under its buttons, and nobody should spend without having read this.
      el('p', { class: 'warn', role: 'note', text: t.confirmWarn }),
      el('p', { class: 'note', text: t.confirmRuns(offer.estimateRuns ?? '?', offer.model || '?', offer.repetitions) }),
      el('p', { class: 'note', k: 'confirm-budget', text: S.summary.budgetPerRun === null ? t.confirmNoCap : t.confirmCap(money(S.summary.budgetPerRun)) }),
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
            act.repRow(c.reputation),
            c.reputation?.trustReason && (c.reputation.trust === 'unknown' || c.reputation.trust === 'stale') ? el('span', { class: 'rep-why', text: c.reputation.trustReason }) : null,
          ),
        ),
      ),
      ...(offer.minTrust === null ? [] : [el('p', { class: 'note', k: 'confirm-min-trust', text: t.rep.minNote(t.rep.trust[offer.minTrust]) })]),
      ...(offer.excluded.length > 0 ? [el('p', { class: 'note', text: t.confirmLeftOut(offer.excluded.length) })] : []),
      ...offer.excluded.map((e) => el('p', { class: 'note left-out', text: leftOutLine(e, offer.minTrust, t.rep) })),
    );
    const run = el('button', { type: 'submit', class: 'btn prim', k: 'confirm-run', text: offer.estimateUsd === null ? t.confirmRunNoCost : t.confirmRun(offer.estimateUsd) });
    // Why a run was refused is said INSIDE the dialog: the rest of the page is out of reach (and out of a screen reader's
    // view) while a dialog is open, so a message under it would be a failure nobody hears about.
    const problem = el('p', { class: 'form-error', role: 'alert', k: 'confirm-error', hidden: true });
    form.append(el('div', { class: 'dialog-foot' }, problem, el('div', { class: 'dialog-actions' }, host.button(t.cancel, () => dialog.close(), { k: 'confirm-cancel' }), run)));
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      run.disabled = true;
      problem.hidden = true;
      problem.textContent = '';
      const result = await host.send(`/api/compare/${offer.id}/run`, { confirm: true });
      run.disabled = false;
      if (!result.ok) {
        problem.textContent = host.errorText(result, t.sendFailed, t.errors);
        problem.hidden = false;
        return;
      }
      dialog.close();
      host.say(t.started);
      act.show(offer.id);
    });
    dialog.replaceChildren(form);
    dialog.setAttribute('aria-labelledby', 'compare-title');
    dialog.showModal();
    // The safe choice has the focus: Enter does not spend money by accident. The dialog still opens at its top (the title
    // and the cost), not scrolled down to that button: on a small screen it is taller than the window.
    $('compare-dialog').querySelector('[data-k="confirm-cancel"]')?.focus({ preventScroll: true });
    dialog.scrollTop = 0;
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
        host.announce(t.copied);
      } catch {
        // No clipboard (an insecure context or a denied permission): the line is selected so Ctrl+C works.
        const range = document.createRange();
        range.selectNodeContents(btn.closest('li')?.querySelector('code') ?? btn);
        getSelection()?.removeAllRanges();
        getSelection()?.addRange(range);
      }
    };
    // Each "Copy" says which line it copies (there can be three of them).
    const row = (line) => {
      const btn = el('button', { type: 'button', class: 'btn small', text: t.copy, 'aria-label': `${t.copy}: ${line}` });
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
      // How to take it away again, when there is a command for it (a plugin).
      if (remove.length > 0) body.append(el('p', { class: 'note', text: t.adoptRemove }), el('ol', { class: 'steps' }, ...remove.map(row)));
    } else {
      body.append(el('p', { class: 'note', text: t.adoptNone }));
    }
    body.append(el('p', { class: 'note', text: `${t.scan[arm.risk] ?? arm.risk}. ${t.scanNote}` }));
    body.append(el('div', { class: 'dialog-actions' }, host.button(t.close, () => adoptDialog.close(), { class: 'btn prim', k: 'adopt-close' })));
    adoptDialog.replaceChildren(el('div', { class: 'sheet' }, body));
    adoptDialog.setAttribute('aria-labelledby', 'adopt-title');
    adoptDialog.showModal();
  }

  function costDelta(arm, base) {
    const t = L();
    if (arm.meanCostUsd === null || base?.meanCostUsd === null || base === undefined) return '–';
    const d = arm.meanCostUsd - base.meanCostUsd;
    return `${d >= 0 ? '+' : '−'}${money(Math.abs(d))} ${t.dCost.toLowerCase()}`;
  }

  dialog.addEventListener('close', () => {
    dialog.replaceChildren();
  });
  adoptDialog.addEventListener('close', () => {
    adoptDialog.replaceChildren();
  });

  return { confirmRun, adoptSheet };
}
