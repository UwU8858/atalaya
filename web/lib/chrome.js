// @ts-check
import { WAITING, terminals, T, ui } from './state.js';
import { $, el } from './dom.js';

export function applyStatic() {
  const t = T();
  document.documentElement.lang = ui.lang;
  document.documentElement.dataset.theme = ui.theme;
  for (const node of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-t]'))) node.textContent = t[node.dataset.t] ?? '';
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
  if (n === 0 && ui.conn !== 'live') return box.replaceChildren();
  box.replaceChildren(t.summary(n));
  if (n > 0) box.append(' ', waiting > 0 ? el('span', { class: 'waiting', text: t.waitingCount(waiting) }) : t.noneWaiting);
}

export function renderBanner() {
  const t = T();
  let pick = null;
  let tone = 'warn';
  let busy = false;
  if (ui.conn === 'nosession') [pick, tone] = [t.bNoSession, 'bad'];
  else if (ui.conn === 'usedlink') [pick, tone] = [t.bUsed, 'bad'];
  else if (ui.conn === 'down') [pick, tone, busy] = [t.bDown, 'bad', true];
  else if (ui.conn === 'stopped') [pick, tone] = [t.bStopped, 'bad'];
  else if (ui.conn === 'reconnecting') [pick, busy] = [t.bReconnecting, true];
  else if (ui.health === 'no_claude') [pick, tone] = [t.bNoClaude, 'bad'];
  else if (ui.health === 'failing') pick = t.bFailing;
  else if (ui.demo) [pick, tone] = [t.bDemo, 'info'];
  else if (ui.health === 'starting' || ui.conn === 'connecting') [pick, tone, busy] = [t.bStarting, 'info', true];
  const banner = $('banner');
  banner.hidden = pick === null;
  if (pick === null) return;
  banner.dataset.tone = tone;
  banner.dataset.busy = busy ? 'yes' : 'no';
  $('banner-title').textContent = pick[0];
  $('banner-text').textContent = pick[1];
}
