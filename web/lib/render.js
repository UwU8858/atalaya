// @ts-check
import { NARROW, terminals, flows, ui } from './state.js';
import { $, keepingFocus } from './dom.js';
import { applyStatic, renderSummary, renderBanner } from './chrome.js';
import { renderLanes } from './lanes.js';
import { ordered, renderList } from './list.js';
import { renderDetail } from './detail.js';
import { compare } from './compare-host.js';

export function render() {
  keepingFocus(() => {
    applyStatic();
    renderSummary();
    renderBanner();
    renderLanes();
    renderList();
    renderDetail();
    compare.render();
  });
}

export function choose(id) {
  ui.selected = id;
  render();
  // On a phone the flow is below the list: take the reader there.
  if (window.matchMedia(NARROW).matches) {
    const detail = $('detail');
    detail.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    detail.focus({ preventScroll: true });
  }
}

export function pickDefault() {
  if (ui.selected !== null && terminals.has(ui.selected)) return;
  // The busiest working terminal, else one with a flow, else the first in the list.
  const working = ordered().filter((t) => t.state === 'working');
  const busiest = working.sort((a, b) => (flows.get(b.id)?.length ?? 0) - (flows.get(a.id)?.length ?? 0))[0];
  ui.selected = busiest?.id ?? [...flows.keys()][0] ?? ordered()[0]?.id ?? null;
}
