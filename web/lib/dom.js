// @ts-check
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
export function say(text) {
  const box = $('notice');
  box.textContent = text;
  box.hidden = text === '';
  clearTimeout(noticeTimer);
  if (text !== '') noticeTimer = setTimeout(() => say(''), 6000);
}

/** Keeps keyboard focus on "the same" control across a re-render (elements carry a data-k key). */
export function keepingFocus(fn) {
  const active = document.activeElement;
  const key = active instanceof HTMLElement ? active.dataset.k : undefined;
  fn();
  if (key === undefined || document.activeElement === active) return;
  const again = document.querySelector(`[data-k="${CSS.escape(key)}"]`);
  if (again instanceof HTMLElement) again.focus({ preventScroll: true });
}
