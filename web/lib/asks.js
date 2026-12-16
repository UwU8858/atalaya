// @ts-check
/** @typedef {import('../../src/shared/waits.ts').WaitView} WaitViewT */
import { answered, waitEls, T, ui } from './state.js';
import { el, button, terminalName, say } from './dom.js';
import { send } from './api.js';
import { render } from './render.js';

export async function answer(wait, payload) {
  if (ui.demo) {
    answered.set(wait.id, `demo:${payload.decision}`);
    refreshWait(wait.id);
    say(T().demoSent(T().demoWhat[payload.decision]));
    return;
  }
  const result = await send(`/api/waits/${wait.id}/answer`, payload);
  if (result.ok) {
    answered.set(wait.id, 'sent');
    refreshWait(wait.id);
    return say(T().sent);
  }
  if (result.status === 409 || result.status === 404) return say(T().already);
  say(result.status === 0 ? T().sendFailed : (result.body.message ?? T().sendFailed));
}

export function permissionTitle(wait) {
  const p = T().perm;
  if (wait.tool === 'Bash' || wait.tool === 'Write' || wait.tool === 'WebFetch' || wait.tool === 'WebSearch') return p[wait.tool];
  if (wait.tool === 'Edit' || wait.tool === 'MultiEdit' || wait.tool === 'NotebookEdit') return p.Edit;
  if (wait.tool === 'Agent' || wait.tool === 'Task') return p.Agent;
  if (wait.tool.startsWith('mcp__')) return p.connector(wait.tool.split('__')[1] ?? '?');
  return p.other(wait.tool);
}

/** A "more" area (reason, changes, other answer) that opens under the buttons. */
export function moreArea(wait, key, labelText, sendLabel, onSend, multiline = true) {
  const id = `${key}-${wait.id}`;
  const field = multiline
    ? el('textarea', { id, k: id, rows: 2, maxLength: 2000 })
    : el('input', { id, k: id, type: 'text', maxLength: 2000, autocomplete: 'off' });
  const box = el(
    'div',
    { class: 'more', hidden: true },
    el('label', { for: id, text: labelText }),
    field,
    el(
      'div',
      { class: 'acts' },
      button(sendLabel, () => onSend(field.value.trim()), { class: 'btn prim', k: `${id}-send` }),
      button(T().cancel, () => {
        box.hidden = true;
        box.previousElementSibling?.querySelector('[data-opens]')?.focus();
      }, { k: `${id}-cancel` }),
    ),
  );
  const toggle = () => {
    box.hidden = !box.hidden;
    if (!box.hidden) field.focus();
  };
  return { box, toggle };
}

/** @param {WaitViewT} wait
 * @returns {HTMLElement} */
export function waitBlock(wait) {
  const t = T();
  const who = terminalName(wait.terminalId);
  const ask = el('div', { class: 'ask', 'data-wait': wait.id });
  const box = el('div', { class: 'ask-box' });
  ask.append(box);

  if (wait.kind === 'permission') {
    box.append(el('p', { class: 'ask-title', text: permissionTitle(wait) }), el('code', { text: wait.detail ?? wait.summary }));
  } else if (wait.kind === 'plan') {
    box.append(el('p', { class: 'ask-title', text: t.plan }), el('code', { text: wait.summary }));
    if (wait.detail && wait.detail !== wait.summary) {
      box.append(el('details', {}, el('summary', { text: t.readPlan, k: `plan-${wait.id}` }), el('pre', { text: wait.detail })));
    }
  } else {
    const qs = wait.questions ?? [];
    box.append(el('p', { class: 'ask-title', text: qs.length > 1 ? t.questions(qs.length) : (qs[0]?.question ?? wait.summary) }));
  }

  const state = answered.get(wait.id);
  if (state !== undefined) {
    ask.append(el('p', { class: 'sent', text: state === 'sent' ? t.sent : t.demoSent(t.demoWhat[state.slice(5)] ?? '') }));
    return ask;
  }
  if (!ui.can.answer && !ui.demo) {
    ask.append(el('p', { class: 'note', text: t.viewOnly }));
    return ask;
  }
  const label = (text) => t.forTerminal(text, who);

  if (wait.kind === 'permission') {
    const deny = moreArea(wait, 'deny', t.denyReason, t.sendDenial, (message) => void answer(wait, message ? { decision: 'deny', message } : { decision: 'deny' }));
    // When part of what would be allowed was hidden or cut, there is no "Allow": only the terminal can say yes.
    const canAllow = !wait.partial && (wait.accepts ?? []).includes('allow');
    if (!canAllow) ask.append(el('p', { class: 'note', text: t.partialNote }));
    ask.append(
      el(
        'div',
        { class: 'acts' },
        ...(canAllow ? [button(t.allowOnce, () => void answer(wait, { decision: 'allow' }), { class: 'btn prim', k: `allow-${wait.id}`, 'aria-label': label(t.allowOnce) })] : []),
        button(t.deny, deny.toggle, { k: `deny-${wait.id}`, 'aria-label': label(t.deny), 'data-opens': '' }),
      ),
      deny.box,
    );
  } else if (wait.kind === 'plan') {
    const change = moreArea(wait, 'change', t.changesLabel, t.sendChanges, (message) => void answer(wait, { decision: 'change_plan', message }));
    ask.append(
      el(
        'div',
        { class: 'acts' },
        button(t.approvePlan, () => void answer(wait, { decision: 'approve_plan' }), { class: 'btn prim', k: `approve-${wait.id}`, 'aria-label': label(t.approvePlan) }),
        button(t.askChanges, change.toggle, { k: `change-${wait.id}`, 'aria-label': label(t.askChanges), 'data-opens': '' }),
      ),
      change.box,
    );
  } else ask.append(...questionControls(wait, label));
  return ask;
}

export function questionControls(wait, label) {
  const t = T();
  const qs = wait.questions ?? [];
  const first = qs[0];
  // One question with one choice: each option is a button, as in the terminal.
  if (qs.length === 1 && first !== undefined && !first.multiSelect) {
    const other = moreArea(wait, 'other', t.otherLabel, t.sendAnswer, (text) => {
      if (text !== '') void answer(wait, { decision: 'answer', answers: { [first.question]: text } });
    }, false);
    return [
      el(
        'div',
        { class: 'acts' },
        first.options.map((option, i) =>
          button(
            [el('span', { text: option.label }), option.description ? el('small', { text: option.description }) : null],
            () => void answer(wait, { decision: 'answer', answers: { [first.question]: option.label } }),
            { class: 'btn opt', k: `opt-${wait.id}-${i}`, 'aria-label': label(option.label) },
          ),
        ),
        button(t.otherAnswer, other.toggle, { class: 'btn quiet', k: `other-${wait.id}`, 'aria-label': label(t.otherAnswer), 'data-opens': '' }),
      ),
      other.box,
    ];
  }
  // Several questions, or several choices: a small form.
  const inputs = [];
  const sets = qs.map((q, qi) => {
    const picks = q.options.map((option, i) => {
      const input = el('input', { type: q.multiSelect ? 'checkbox' : 'radio', name: `${wait.id}-q${qi}`, value: option.label, k: `q-${wait.id}-${qi}-${i}` });
      return { input, row: el('label', { class: 'choice' }, input, el('span', {}, option.label, option.description ? el('small', { text: option.description }) : null)) };
    });
    const otherId = `q-${wait.id}-${qi}-other`;
    const other = el('input', { type: 'text', id: otherId, k: otherId, maxLength: 2000, autocomplete: 'off' });
    inputs.push({ question: q.question, picks: picks.map((p) => p.input), other });
    return el(
      'fieldset',
      {},
      el('legend', { text: q.question }),
      picks.map((p) => p.row),
      el('div', { class: 'more' }, el('label', { for: otherId, text: t.otherLabel }), other),
    );
  });
  const sendAll = button(
    t.sendAnswers,
    () => {
      const answers = {};
      for (const { question, picks, other } of inputs) {
        const chosen = picks.filter((p) => p.checked).map((p) => p.value);
        answers[question] = other.value.trim() !== '' ? other.value.trim() : chosen.join(', ');
      }
      void answer(wait, { decision: 'answer', answers });
    },
    { class: 'btn prim', k: `send-${wait.id}`, 'aria-label': label(t.sendAnswers) },
  );
  return [el('div', { class: 'more' }, sets), el('div', { class: 'acts' }, sendAll)];
}

export function waitElement(wait) {
  let node = waitEls.get(wait.id);
  if (node === undefined) {
    node = waitBlock(wait);
    waitEls.set(wait.id, node);
  }
  return node;
}

export function refreshWait(id) {
  waitEls.delete(id);
  render();
}

export function attachRow(t) {
  const command = `claude attach ${t.id.slice(0, 8)}`;
  return el(
    'div',
    { class: 'cmd-row' },
    el('code', { class: 'cmd', text: command }),
    button(T().copy, () => {
      navigator.clipboard.writeText(command).then(
        () => say(T().copied),
        () => say(T().copyFailed),
      );
    }, { class: 'btn quiet', k: `copy-${t.id}`, 'aria-label': T().copyCommand(t.name) }),
  );
}
