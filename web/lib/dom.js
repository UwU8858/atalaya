// @ts-check
import { refusalText } from './errors.js';
import { terminals, T, ui } from './state.js';

/**
 * The element with this id. It is always there (index.html has it); a missing one is a bug, so it throws.
 * @param {string} id
 * @returns {any}
 */
export const $ = (id) => {
  const node = document.getElementById(id);
  if (node === null) throw new Error(`missing #${id}`);
  return node;
};

/** Creates an element: el('p', { class: 'x', k: 'focus-key', text: '...' }, ...children). */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'k') node.dataset.k = value;
    else if (key === 'on') for (const [type, fn] of Object.entries(value)) node.addEventListener(type, fn);
    else if (key in node && typeof value !== 'string') node[key] = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat()) if (child !== null && child !== undefined && child !== false) node.append(child);
  return node;
}

export function button(label, onClick, props = {}) {
  return el('button', { type: 'button', class: 'btn', ...props, on: { click: onClick } }, label);
}

export function clock(ms) {
  return new Intl.DateTimeFormat(ui.lang === 'es' ? 'es-MX' : 'en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(ms);
}

export function span(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 10) return s % 60 === 0 ? `${m} min` : `${m} min ${s % 60} s`;
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 === 0 ? `${h} h` : `${h} h ${m % 60} min`;
}

/** How long ago, rounded the way people say it: seconds, then minutes, then hours. */
export function ago(ms) {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  return span(s * 1000 - (s % 60) * 1000);
}

export function stateName(state) {
  return T().states[state] ?? T().states.unknown;
}

export function terminalName(id) {
  return terminals.get(id)?.name ?? '';
}

let noticeTimer = 0;
/**
 * A short message at the bottom of the page. The place that announces it (#notice) is always on the page and only its
 * text changes, which is what screen readers need to read it out; the box around it shows only while there is text, and
 * has a button to close it (it sits over the page, and on a phone it can cover a button).
 */
export function say(text) {
  $('notice').textContent = text;
  $('notice-box').dataset.empty = text === '' ? 'yes' : 'no';
  $('notice-close').hidden = text === '';
  clearTimeout(noticeTimer);
  if (text !== '') noticeTimer = setTimeout(() => say(''), 6000);
}

/** What to tell the person when the server said no, in the language of the page. `extra` holds the codes a view words in its own way. */
export function errorText(result, fallback, extra = {}) {
  return refusalText(ui.lang, { ...T().errors, ...extra }, result, fallback);
}

/**
 * Keeps keyboard focus on "the same" control across a re-render (elements carry a data-k key). When that control is gone
 * (the question was answered, the card was dismissed), focus goes to the control its area names in `data-back`, so a
 * keyboard or screen-reader user is never dropped at the top of the page.
 */
export function keepingFocus(fn) {
  const active = document.activeElement;
  const key = active instanceof HTMLElement ? active.dataset.k : undefined;
  const back = active instanceof HTMLElement ? /** @type {HTMLElement | null} */ (active.closest('[data-back]'))?.dataset.back : undefined;
  fn();
  if (document.activeElement === active && active?.isConnected) return;
  for (const wanted of [key, back]) {
    if (wanted === undefined) continue;
    const again = document.querySelector(`[data-k="${CSS.escape(wanted)}"]`);
    if (again instanceof HTMLElement && !(/** @type {any} */ (again).disabled) && again.getClientRects().length > 0) {
      again.focus({ preventScroll: true });
      return;
    }
  }
}
