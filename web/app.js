// @ts-check
// Atalaya's page: the lanes of the day, the terminal cards (with what each one asks you, answered right on the
// card), the flow of the chosen terminal as a timeline, and a form to open a terminal.
//  - Text is set with textContent only (Trusted Types is on: no HTML strings anywhere).
//  - Positions are set through the CSSOM (element.style), which the strict CSP allows; no style attributes.
//  - Every write sends the CSRF token. In demo mode nothing is sent: the buttons only say what they would do.
//  - English and Spanish, chosen from the browser, with a selector. Light and dark themes.
//
// The code is split by view, in lib/: text (the words), state, dom (small helpers), api (talking to the server),
// asks (what a terminal asks), chrome / lanes / list / detail (the parts of the page), render (draws them all),
// open (the "open a terminal" form), words (what the four words mean), live (the event stream) and compare-host (the Compare view, in compare.js).
import { $, say } from './lib/dom.js';
import { applyStatic } from './lib/chrome.js';
import { renderLanes } from './lib/lanes.js';
import { fillDialog, dialog } from './lib/open.js';
import { render } from './lib/render.js';
import { readSaved, save, ui, waitEls } from './lib/state.js';
import { start } from './lib/live.js';
import { compare } from './lib/compare-host.js';
import './lib/words.js';

// ---------------------------------------------------------------------------------------------------------------
// Language and theme

$('lang').addEventListener('change', (event) => {
  ui.lang = /** @type {HTMLSelectElement} */ (event.target).value === 'es' ? 'es' : 'en';
  save('atalaya-lang', ui.lang);
  waitEls.clear();
  render();
  if (dialog.open) fillDialog();
});

$('theme').addEventListener('click', () => {
  ui.theme = ui.theme === 'dark' ? 'light' : 'dark';
  save('atalaya-theme', ui.theme);
  applyStatic();
});

// Closing the message puts the keyboard back in the page, not at its top (the button it was on goes away).
$('notice-close').addEventListener('click', () => {
  const inside = $('notice-box').contains(document.activeElement);
  say('');
  if (inside) $('main').focus({ preventScroll: true });
});

// "Skip to the terminals" goes to what is on screen: the list, the flow when there is no list, or the Compare view.
$('skip').addEventListener('click', (event) => {
  event.preventDefault();
  const list = $('terminals-title');
  const target = compare.isOpen() ? $('view-compare') : list.getClientRects().length > 0 ? list : $('detail');
  target.focus();
  target.scrollIntoView({ block: 'start' });
});

// Times and lanes move without any event.
setInterval(render, 15_000);
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
  if (readSaved('atalaya-theme') !== null) return;
  ui.theme = e.matches ? 'dark' : 'light';
  applyStatic();
});
window.addEventListener('resize', () => {
  renderLanes();
});
start();
