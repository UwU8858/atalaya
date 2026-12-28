// @ts-check
import { refusalText } from './errors.js';
import { terminals, waitEls, T, ui } from './state.js';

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
  // From two days on, days and hours ("3 d 4 h"), never "9600 h".
  if (h >= 48) return h % 24 === 0 ? `${Math.floor(h / 24)} d` : `${Math.floor(h / 24)} d ${h % 24} h`;
  return m % 60 === 0 ? `${h} h` : `${h} h ${m % 60} min`;
}

/** How long ago, rounded the way people say it: seconds, then minutes, then hours, then days. */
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
/** How long a plain message stays, counted from when nobody is reading it (the pointer or the keyboard on it). */
const NOTICE_MS = 6000;
/**
 * A short message at the bottom of the page. The place that announces it (#notice) is always on the page and only its
 * text changes, which is what screen readers need to read it out; the box around it shows only while there is text, and
 * has a button to close it (it sits over the page, and on a phone it can cover a button).
 * A plain message goes away by itself, but never while the pointer or the keyboard is on it. One that says something went
 * wrong (`tone` 'error') stays until it is closed or another message takes its place: it may be the only place that says it.
 * @param {string} text
 * @param {'info' | 'error'} [tone]
 */
export function say(text, tone = 'info') {
  $('notice').textContent = text;
  const box = $('notice-box');
  box.dataset.empty = text === '' ? 'yes' : 'no';
  box.dataset.tone = tone;
  $('notice-close').hidden = text === '';
  clearTimeout(noticeTimer);
  if (text !== '' && tone !== 'error') noticeTimer = setTimeout(fade, NOTICE_MS);
}

function fade() {
  const box = $('notice-box');
  if (box.contains(document.activeElement) || box.matches(':hover')) {
    noticeTimer = setTimeout(fade, NOTICE_MS);
    return;
  }
  say('');
}

/** Tells a screen reader something that is not written anywhere else (a button that turned on). */
export function announce(text) {
  const place = $('sr-live');
  if (place.textContent !== text) place.textContent = text;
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

// ---------------------------------------------------------------------------------------------------------------
// Drawing again without replacing what did not change. The page draws itself every few seconds and on every event of
// any terminal; taking nodes out and putting them back would send a long plan back to its first line, make the keyboard
// lose and regain its place, and make a screen reader lose where it was reading. So a draw builds the new nodes and
// `patch` only changes what differs: a node is "the same one" when it has the same key (data-id for a terminal, data-k
// for a control, data-wait for what a terminal asks), or, without keys, the same place and tag.

/** @param {Node} node */
function keyOf(node) {
  if (!(node instanceof HTMLElement)) return null;
  const { slot, wait, id, k } = node.dataset;
  if (slot !== undefined) return `w:${slot}`;
  if (wait !== undefined) return `w:${wait}`;
  if (id !== undefined) return `i:${id}`;
  if (k !== undefined) return `k:${k}`;
  return null;
}

/** The block kept for a wait (what you typed lives in it) that a placeholder stands for. */
function keptFor(node) {
  return node instanceof HTMLElement && node.dataset.slot !== undefined ? (waitEls.get(node.dataset.slot) ?? null) : null;
}

/**
 * A placeholder for the kept block of a wait. A draw puts it where the block goes, and `patch` puts the block itself there
 * without ever taking it out of the page when it already is in place.
 * @param {string} id
 */
export const slot = (id) => el('div', { 'data-slot': id });

/** A node that is new to the page, with the kept blocks in the places of its placeholders. */
function filled(node) {
  if (!(node instanceof HTMLElement)) return node;
  for (const holder of [...node.querySelectorAll('[data-slot]')]) {
    const kept = keptFor(holder);
    if (kept === null) holder.remove();
    else holder.replaceWith(kept);
  }
  return node;
}

/** Makes `node` look like `next` (same tag), changing only what differs. Its listeners stay: same key, same job. */
function update(node, next) {
  if (!(node instanceof HTMLElement) || !(next instanceof HTMLElement)) {
    if (node.nodeValue !== next.nodeValue) node.nodeValue = next.nodeValue;
    return;
  }
  if (node.isEqualNode(next)) return;
  for (const { name } of [...node.attributes]) if (!next.hasAttribute(name)) node.removeAttribute(name);
  for (const { name, value } of [...next.attributes]) {
    // Positions go through the CSSOM: the page's rules allow no style attributes.
    if (name === 'style') {
      if (node.style.cssText !== next.style.cssText) node.style.cssText = next.style.cssText;
    } else if (node.getAttribute(name) !== value) node.setAttribute(name, value);
  }
  patch(node, [...next.childNodes]);
}

/**
 * Gives `parent` the children `next`, reusing the ones it has.
 * @param {Element} parent
 * @param {Node[]} next
 */
export function patch(parent, next) {
  const old = new Map();
  for (const child of parent.children) {
    const key = keyOf(child);
    if (key !== null && !old.has(key)) old.set(key, child);
  }
  const used = new Set();
  /** @type {ChildNode | null} */
  let cursor = parent.firstChild;
  for (const wanted of next) {
    /** @type {Node | null} */
    let use = keptFor(wanted);
    if (use === null && wanted instanceof HTMLElement && wanted.dataset.slot !== undefined) continue; // its wait is gone
    if (use === null) {
      const key = keyOf(wanted);
      const match = key !== null ? old.get(key) : cursor !== null && keyOf(cursor) === null ? cursor : undefined;
      if (match !== undefined && !used.has(match) && match.nodeName === wanted.nodeName) {
        update(match, wanted);
        use = match;
      } else use = filled(wanted);
    }
    if (use === null) continue;
    used.add(use);
    if (cursor !== null && use === cursor) cursor = cursor.nextSibling;
    else parent.insertBefore(use, cursor);
  }
  while (cursor !== null) {
    const after = cursor.nextSibling;
    cursor.remove();
    cursor = after;
  }
}
