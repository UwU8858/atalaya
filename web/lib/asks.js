// @ts-check
/** @typedef {import('../../src/shared/waits.ts').WaitView} WaitViewT */
import { answered, terminals, waitEls, T, ui } from './state.js';
import { el, button, errorText, terminalName, say, announce } from './dom.js';
import { send } from './api.js';
import { render } from './render.js';

/** The longest reason, request for changes or typed answer: the server and the hook take this many characters, whole. */
const TEXT_MAX = 2000;

export async function answer(wait, payload) {
  // Where the keyboard was: when the buttons are replaced by "Sent", focus goes to that line and not to the top of the page.
  const hadFocus = waitEls.get(wait.id)?.contains(document.activeElement) === true;
  const done = (state) => {
    answered.set(wait.id, state);
    refreshWait(wait.id);
    if (hadFocus) /** @type {HTMLElement | null} */ (document.querySelector(`[data-k="sent-${wait.id}"]`))?.focus({ preventScroll: true });
  };
  if (ui.demo) {
    done(`demo:${payload.decision}`);
    say(T().demoSent(T().demoWhat[payload.decision]));
    return;
  }
  const result = await send(`/api/waits/${wait.id}/answer`, payload);
  if (result.ok) {
    done('sent');
    return say(T().sent);
  }
  if (result.status === 409 || result.status === 404) return say(T().already);
  say(errorText(result, T().sendFailed), 'error');
}

function permissionTitle(wait) {
  const p = T().perm;
  if (wait.tool === 'Bash' || wait.tool === 'Write' || wait.tool === 'WebFetch' || wait.tool === 'WebSearch') return p[wait.tool];
  if (wait.tool === 'Edit' || wait.tool === 'MultiEdit' || wait.tool === 'NotebookEdit') return p.Edit;
  if (wait.tool === 'Agent' || wait.tool === 'Task') return p.Agent;
  if (wait.tool.startsWith('mcp__')) {
    // mcp__<connector>__<action>: the action is what would run, so it is always shown ("read_rows" is not "delete_all").
    const [, server = '', ...action] = wait.tool.split('__');
    return p.connector(server || '?', action.join('__') || '?');
  }
  return p.other(wait.tool);
}

/**
 * A "more" area (reason, changes, other answer) that opens under the buttons. Its button says whether it is open
 * (aria-expanded) and which area it opens; Escape or "Cancel" close it and take the keyboard back to that button.
 */
function moreArea(wait, key, labelText, sendLabel, onSend, multiline = true) {
  const id = `${key}-${wait.id}`;
  // The field's own key: the button that opens this area is `id` (two controls with one key would swap focus on a redraw).
  const field = multiline
    ? el('textarea', { id, k: `${id}-text`, rows: 2, maxLength: TEXT_MAX })
    : el('input', { id, k: `${id}-text`, type: 'text', maxLength: TEXT_MAX, autocomplete: 'off' });
  // A field marked as wrong (nothing written) loses the mark as soon as something is typed.
  field.addEventListener('input', () => field.removeAttribute('aria-invalid'));
  /** @type {HTMLButtonElement | null} */
  let opener = null;
  const setOpen = (open) => {
    box.hidden = !open;
    opener?.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) field.focus();
  };
  const close = () => {
    setOpen(false);
    opener?.focus();
  };
  const box = el(
    'div',
    { class: 'more', id: `${id}-area`, hidden: true },
    el('label', { for: id, text: labelText }),
    field,
    el('div', { class: 'acts' }, button(sendLabel, () => onSend(field.value.trim(), field), { class: 'btn prim', k: `${id}-send` }), button(T().cancel, close, { k: `${id}-cancel` })),
  );
  box.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    close();
  });
  /** The button that opens and closes the area. */
  const openerButton = (text, props) => {
    opener = button(text, () => setOpen(box.hidden), { ...props, 'data-opens': '', 'aria-expanded': 'false', 'aria-controls': `${id}-area` });
    return opener;
  };
  return { box, openerButton };
}

/**
 * The text a permission would allow, in a box that scrolls when it is long. Nobody should allow an end they did not see
 * (`... && curl x | sh` on line 31 of a box that shows 12), so while the end of the text is out of sight "Allow" is off
 * and a line says why; scrolling to the end, or the "show all of it" button, turns it on.
 * @param {WaitViewT} wait
 * @param {HTMLButtonElement | null} allow
 */
function readBox(wait, allow) {
  const t = T();
  const text = wait.detail ?? wait.summary;
  const code = el('code', { class: 'ask-text', k: `req-${wait.id}`, text });
  const note = el('p', { class: 'note long-note', id: `long-${wait.id}`, k: `long-${wait.id}`, hidden: true });
  const open = () => {
    code.classList.add('open');
  };
  if (typeof ResizeObserver !== 'function') {
    open(); // nothing to watch the box with: show everything
    return { code, note };
  }
  const showAll = button(t.showAll, open, { class: 'btn small', k: `showall-${wait.id}`, 'aria-label': t.forTerminal(t.showAll, terminalName(wait.terminalId)) });
  note.append(t.longRequest(text.split('\n').length), ' ', showAll);
  if (allow !== null) {
    allow.disabled = true;
    // While it is off, the button says why (the note), and says so again when it turns on.
    allow.setAttribute('aria-describedby', note.id);
  }
  let seen = false;
  // Asked whenever the box changes size (it first gets one when the card is drawn) and whenever it is scrolled.
  const check = () => {
    if (seen || !code.isConnected || code.clientHeight === 0) return;
    const atEnd = code.scrollTop + code.clientHeight >= code.scrollHeight - 2;
    if (!atEnd) {
      // The end is out of sight. The box can be scrolled with the keyboard too.
      note.hidden = false;
      code.tabIndex = 0;
      code.setAttribute('role', 'group');
      code.setAttribute('aria-label', t.requestLabel);
      return;
    }
    seen = true;
    watcher.disconnect();
    code.removeEventListener('scroll', check);
    const fromNote = note.contains(document.activeElement);
    note.hidden = true;
    if (allow !== null) {
      allow.disabled = false;
      allow.removeAttribute('aria-describedby');
      announce(t.allowOn(t.allowOnce, terminalName(wait.terminalId)));
    }
    if (fromNote) (allow ?? code).focus({ preventScroll: true });
  };
  const watcher = new ResizeObserver(check);
  watcher.observe(code);
  code.addEventListener('scroll', check, { passive: true });
  return { code, note };
}

/** @param {WaitViewT} wait
 * @returns {HTMLElement} */
function waitBlock(wait) {
  const t = T();
  const who = terminalName(wait.terminalId);
  // When this block goes away (answered, or closed in the terminal), keyboard focus goes back to its card's button.
  const ask = el('div', { class: 'ask', 'data-wait': wait.id, 'data-back': `pick-${wait.terminalId}` });
  const box = el('div', { class: 'ask-box' });
  ask.append(box);
  const label = (text) => t.forTerminal(text, who);
  const state = answered.get(wait.id);
  const canAnswer = state === undefined && (ui.can.answer || ui.demo);
  // When part of what would be allowed was hidden or cut, there is no "Allow": only the terminal can say yes.
  const canAllow = wait.kind === 'permission' && !wait.partial && (wait.accepts ?? []).includes('allow');
  const allow = canAnswer && canAllow ? button(t.allowOnce, () => void answer(wait, { decision: 'allow' }), { class: 'btn prim', k: `allow-${wait.id}`, 'aria-label': label(t.allowOnce) }) : null;
  let longNote = null;

  if (wait.kind === 'permission') {
    const shown = readBox(wait, allow);
    longNote = shown.note;
    box.append(el('p', { class: 'ask-title', text: permissionTitle(wait) }), shown.code);
  } else if (wait.kind === 'plan') {
    box.append(el('p', { class: 'ask-title', text: t.plan }), el('code', { text: wait.summary }));
    if (wait.detail && wait.detail !== wait.summary) {
      box.append(el('details', {}, el('summary', { text: t.readPlan, k: `plan-${wait.id}` }), el('pre', { text: wait.detail, k: `plantext-${wait.id}`, tabindex: '0', role: 'group', 'aria-label': t.planLabel })));
    }
  } else {
    const qs = wait.questions ?? [];
    box.append(el('p', { class: 'ask-title', text: qs.length > 1 ? t.questions(qs.length) : (qs[0]?.question ?? wait.summary) }));
  }

  if (state !== undefined) {
    ask.append(el('p', { class: 'sent', tabindex: '-1', k: `sent-${wait.id}`, text: state === 'sent' ? t.sent : t.demoSent(t.demoWhat[state.slice(5)] ?? '') }));
    return ask;
  }
  if (!canAnswer) {
    ask.append(el('p', { class: 'note', text: t.viewOnly }));
    return ask;
  }

  if (wait.kind === 'permission') {
    const deny = moreArea(wait, 'deny', t.denyReason, t.sendDenial, (message) => void answer(wait, message ? { decision: 'deny', message } : { decision: 'deny' }));
    const denyButton = deny.openerButton(t.deny, { k: `deny-${wait.id}`, 'aria-label': label(t.deny) });
    if (allow === null) ask.append(el('p', { class: 'note', text: t.partialNote }));
    else if (longNote !== null) ask.append(longNote);
    ask.append(
      el(
        'div',
        { class: 'acts' },
        ...(allow === null ? [] : [allow]),
        denyButton,
      ),
      deny.box,
    );
  } else if (wait.kind === 'plan') {
    const change = moreArea(wait, 'change', t.changesLabel, t.sendChanges, (message, field) => {
      if (message !== '') return void answer(wait, { decision: 'change_plan', message });
      field.setAttribute('aria-invalid', 'true');
      say(t.errors.message_needed, 'error');
      field.focus();
    });
    // A plan whose end the page could not show is not approved here; one with something hidden says so.
    const canApprove = !wait.partial && (wait.accepts ?? []).includes('approve_plan');
    if (!canApprove) ask.append(el('p', { class: 'note', k: `plan-cut-${wait.id}`, text: t.planCut }));
    else if (wait.masked) ask.append(el('p', { class: 'note', k: `plan-masked-${wait.id}`, text: t.planMasked }));
    ask.append(
      el(
        'div',
        { class: 'acts' },
        ...(canApprove ? [button(t.approvePlan, () => void answer(wait, { decision: 'approve_plan' }), { class: 'btn prim', k: `approve-${wait.id}`, 'aria-label': label(t.approvePlan) })] : []),
        change.openerButton(t.askChanges, { k: `change-${wait.id}`, 'aria-label': label(t.askChanges) }),
      ),
      change.box,
    );
  } else if (wait.partial || !(wait.accepts ?? []).includes('answer')) {
    // Questions the page cannot answer (two with the same words): no form to fill in for nothing, but where to answer.
    const term = terminals.get(wait.terminalId);
    ask.append(el('p', { class: 'note', k: `no-answer-${wait.id}`, text: t.errors.wrong_answer }), ...(term === undefined ? [] : [attachRow(term)]));
  } else ask.append(...questionControls(wait, who));
  return ask;
}

// A question is answered by POSITION: which option of which question, or free text. The page never sends the words of
// a question or an option back, because what it has are the words cleaned for the screen (cut, masked), which may not
// be the ones the terminal asked with. The server puts the terminal's own words in.
function questionControls(wait, who) {
  const t = T();
  const qs = wait.questions ?? [];
  const first = qs[0];
  // A question with more options than the page lists says how many it does not list.
  const notListed = (q, qi) => (q.moreOptions > 0 ? el('p', { class: 'note', k: `more-options-${wait.id}-${qi}`, text: t.moreOptions(q.moreOptions) }) : null);
  // One question with one choice: each option is a button, as in the terminal.
  if (qs.length === 1 && first !== undefined && !first.multiSelect) {
    const other = moreArea(wait, 'other', t.otherLabel, t.sendAnswer, (text) => {
      if (text !== '') void answer(wait, { decision: 'answer', picks: [{ text }] });
    }, false);
    return [
      el(
        'div',
        { class: 'acts' },
        first.options.map((option, i) =>
          // Its name is what everybody sees (the option and its description), then which terminal it answers: a name that
          // starts with the visible words is what voice control needs.
          button(
            [el('span', { text: option.label }), option.description ? el('small', { text: option.description }) : null, el('span', { class: 'sr', text: ` (${who})` })],
            () => void answer(wait, { decision: 'answer', picks: [{ options: [i] }] }),
            { class: 'btn opt', k: `opt-${wait.id}-${i}` },
          ),
        ),
        other.openerButton(t.otherAnswer, { class: 'btn quiet', k: `other-${wait.id}`, 'aria-label': t.forTerminal(t.otherAnswer, who) }),
      ),
      notListed(first, 0),
      other.box,
    ].filter((node) => node !== null);
  }
  // Several questions, or several choices: a small form.
  const inputs = [];
  const sets = qs.map((q, qi) => {
    const picks = q.options.map((option, i) => {
      const input = el('input', { type: q.multiSelect ? 'checkbox' : 'radio', name: `${wait.id}-q${qi}`, value: String(i), k: `q-${wait.id}-${qi}-${i}` });
      return { input, row: el('label', { class: 'choice' }, input, el('span', {}, option.label, option.description ? el('small', { text: option.description }) : null)) };
    });
    const otherId = `q-${wait.id}-${qi}-other`;
    const other = el('input', { type: 'text', id: otherId, k: otherId, maxLength: TEXT_MAX, autocomplete: 'off' });
    inputs.push({ picks: picks.map((p) => p.input), other });
    return el(
      'fieldset',
      {},
      el('legend', { text: q.question }),
      picks.map((p) => p.row),
      notListed(q, qi),
      el('div', { class: 'more' }, el('label', { for: otherId, text: t.otherLabel }), other),
    );
  });
  const sendAll = button(
    t.sendAnswers,
    () => {
      const picks = inputs.map(({ picks: boxes, other }) => ({ options: boxes.flatMap((box, i) => (box.checked ? [i] : [])), text: other.value.trim() }));
      const missing = picks.findIndex((pick) => pick.text === '' && pick.options.length === 0);
      if (missing >= 0) {
        // Said here, in the language of the page, and the keyboard goes to the question that has no answer.
        say(t.errors.invalid_answers, 'error');
        (inputs[missing]?.picks[0] ?? inputs[missing]?.other)?.focus();
        return;
      }
      void answer(wait, { decision: 'answer', picks: picks.map((pick) => (pick.text !== '' ? { text: pick.text } : { options: pick.options })) });
    },
    { class: 'btn prim', k: `send-${wait.id}`, 'aria-label': t.forTerminal(t.sendAnswers, who) },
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

function refreshWait(id) {
  waitEls.delete(id);
  render();
}

export function attachRow(t) {
  // A session id is long: Claude Code takes its first 8 characters. Any other id (the demo's) is said whole.
  const command = `claude attach ${/^[0-9a-f]{8}-/i.test(t.id) ? t.id.slice(0, 8) : t.id}`;
  return el(
    'div',
    { class: 'cmd-row' },
    el('code', { class: 'cmd', text: command }),
    button(T().copy, () => {
      navigator.clipboard.writeText(command).then(
        () => say(T().copied),
        () => say(T().copyFailed, 'error'),
      );
    }, { class: 'btn quiet', k: `copy-${t.id}`, 'aria-label': T().copyCommand(t.name) }),
  );
}
