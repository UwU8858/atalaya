// @ts-check
import { WAITING, terminals, T, ui } from './state.js';
import { $, el } from './dom.js';

export function applyStatic() {
  const t = T();
  document.documentElement.lang = ui.lang;
  document.documentElement.dataset.theme = ui.theme;
  for (const node of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-t]'))) setLive(node, t[node.dataset.t] ?? '');
  for (const node of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-tp]'))) node.setAttribute('placeholder', t[node.dataset.tp] ?? '');
  $('lang').value = ui.lang;
  const toggle = $('theme');
  toggle.setAttribute('aria-pressed', ui.theme === 'dark' ? 'true' : 'false');
  document.title = waitingCount() > 0 ? `(${waitingCount()}) Atalaya` : 'Atalaya';
}

export function waitingCount() {
  let n = 0;
  for (const t of terminals.values()) if (WAITING.has(t.state)) n++;
  return n;
}

export function renderSummary() {
  const t = T();
  const n = terminals.size;
  const waiting = waitingCount();
  const box = $('summary');
  // While Atalaya is unreachable the list may be stale or empty: say nothing rather than "nothing runs".
  const silent = n === 0 && ui.conn !== 'live';
  const tail = silent || n === 0 ? '' : waiting > 0 ? t.waitingCount(waiting) : t.noneWaiting;
  const text = silent ? '' : `${t.summary(n)}${tail === '' ? '' : ` ${tail}`}`;
  // This place is read out by screen readers whenever it changes: it is written only when its words really changed (the
  // page redraws every few seconds, and "5 terminals today" would be said again and again).
  if (box.textContent === text) return;
  if (silent) return box.replaceChildren();
  box.replaceChildren(t.summary(n));
  if (tail !== '') box.append(' ', waiting > 0 ? el('span', { class: 'waiting', text: tail }) : tail);
}

/** Sets the text of a place that is read out when it changes, only if it changed. */
function setLive(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

export function renderBanner() {
  const t = T();
  let pick = null;
  let tone = 'warn';
  let busy = false;
  if (ui.conn === 'nosession') [pick, tone] = [t.bNoSession, 'bad'];
  else if (ui.conn === 'usedlink') [pick, tone] = [t.bUsed, 'bad'];
  else if (ui.conn === 'restarted') [pick, tone] = [t.bRestarted, 'bad'];
  else if (ui.conn === 'down') [pick, tone, busy] = [t.bDown, 'bad', true];
  else if (ui.conn === 'stopped') [pick, tone] = [t.bStopped, 'bad'];
  else if (ui.conn === 'reconnecting') [pick, busy] = [t.bReconnecting, true];
  else if (ui.health === 'no_claude') [pick, tone] = [t.bNoClaude, 'bad'];
  else if (ui.health === 'failing') pick = t.bFailing;
  else if (ui.demo) [pick, tone] = [t.bDemo, 'info'];
  else if (ui.health === 'starting' || ui.conn === 'connecting') [pick, tone, busy] = [t.bStarting, 'info', true];
  const banner = $('banner');
  if (banner.hidden !== (pick === null)) banner.hidden = pick === null;
  if (pick === null) return;
  if (banner.dataset.tone !== tone) banner.dataset.tone = tone;
  if (banner.dataset.busy !== (busy ? 'yes' : 'no')) banner.dataset.busy = busy ? 'yes' : 'no';
  setLive($('banner-title'), pick[0]);
  setLive($('banner-text'), pick[1]);
}
