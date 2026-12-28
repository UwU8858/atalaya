// @ts-check
import { WAITING, lanes, terminals, T, ui } from './state.js';
import { $, el, button, clock, patch, stateName } from './dom.js';
import { choose, render } from './render.js';

/** With more terminals than this the lanes are folded, so the cards that wait for an answer stay on the first screen. */
const LANES_SHOWN = 8;
/** The last stretches of a lane that a screen reader is told about, one by one. */
const STRETCHES_READ = 5;
let showAll = false;

const firstMs = (term) => lanes.get(term.id)?.[0]?.fromMs ?? term.sinceMs;

function laneOrder() {
  return [...terminals.values()].sort((a, b) => firstMs(a) - firstMs(b));
}

/** The lanes to draw: all of them, or (folded) the ones that need you, then the busy ones, then the latest to change. */
function shownLanes(list) {
  if (showAll || list.length <= LANES_SHOWN) return list;
  const rank = (term) => (WAITING.has(term.state) ? 0 : term.state === 'working' ? 1 : term.id === ui.selected ? 2 : 3);
  const keep = new Set([...list].sort((a, b) => rank(a) - rank(b) || b.sinceMs - a.sinceMs).slice(0, LANES_SHOWN));
  return list.filter((term) => keep.has(term));
}

$('lanes-toggle').addEventListener('click', () => {
  showAll = !showAll;
  render();
});

export function renderLanes() {
  const t = T();
  const now = Date.now();
  const all = laneOrder();
  const list = shownLanes(all);
  const box = $('lanes');
  const hours = $('hours');
  const rows = [];
  $('lanes-empty').hidden = all.length > 0;
  if (all.length === 0) $('lanes-empty').textContent = t.lanesEmpty;
  hours.parentElement.hidden = all.length === 0;
  const folded = all.length > LANES_SHOWN;
  $('lanes-more').hidden = !folded;
  if (folded) {
    const some = showAll ? '' : t.lanesSome(list.length, all.length);
    if ($('lanes-some').textContent !== some) $('lanes-some').textContent = some;
    const toggle = $('lanes-toggle');
    const words = showAll ? t.lanesFewer : t.lanesAll(all.length);
    if (toggle.textContent !== words) toggle.textContent = words;
    toggle.setAttribute('aria-expanded', showAll ? 'true' : 'false');
  }
  if (all.length === 0) {
    patch(box, []);
    hours.replaceChildren();
    return;
  }
  // The window: from the hour before the first stretch (at least one hour, at most twelve) until now.
  let first = now;
  for (const term of list) first = Math.min(first, firstMs(term));
  const hour = 3600_000;
  const start = Math.max(now - 12 * hour, Math.min(now - hour, Math.floor(first / hour) * hour));
  const total = now - start;
  const pct = (ms) => `${(((ms - start) / total) * 100).toFixed(3)}%`;

  for (const term of list) {
    const segments = lanes.get(term.id) ?? [{ state: term.state, fromMs: term.sinceMs }];
    const track = el('div', { class: 'track', 'aria-hidden': 'true' });
    const stretches = [];
    segments.forEach((seg, i) => {
      const from = Math.max(seg.fromMs, start);
      const end = segments[i + 1]?.fromMs ?? null;
      const to = Math.min(now, end ?? now);
      if (to <= from) return;
      // Each stretch says what it is in words (a tooltip for the mouse, a sentence for a screen reader), not by colour alone.
      const words = end === null ? t.laneNow(stateName(seg.state), clock(seg.fromMs)) : t.laneStretch(stateName(seg.state), clock(seg.fromMs), clock(end));
      stretches.push(words);
      const bar = el('i', { class: `seg st-${seg.state}`, title: words });
      bar.style.left = pct(from);
      bar.style.width = `${(((to - from) / total) * 100).toFixed(3)}%`;
      track.append(bar);
    });
    const nowLine = el('span', { class: 'now' });
    nowLine.style.left = '100%';
    track.append(nowLine);
    const last = segments.at(-1) ?? { state: term.state, fromMs: term.sinceMs };
    const nameBtn = button(term.name, () => choose(term.id), { class: 'lane-name', tabIndex: -1, 'aria-hidden': 'true', title: term.name, dir: 'auto' });
    // For a screen reader: where it is now, then its last stretches, newest first.
    const earlier = stretches.slice(0, -1).reverse();
    const read = earlier.slice(0, STRETCHES_READ);
    if (earlier.length > read.length) read.push(t.laneEarlier(earlier.length - read.length));
    const spoken = [t.laneSr(term.name, stateName(last.state).toLowerCase(), clock(last.fromMs)), ...read].join('. ');
    rows.push(
      el(
        'li',
        { class: `lane${term.id === ui.selected ? ' sel' : ''}`, 'data-id': term.id, 'aria-current': term.id === ui.selected ? 'true' : null },
        nameBtn,
        track,
        el('span', { class: 'sr', text: spoken }),
      ),
    );
  }

  // Only what changed is changed: a screen reader does not lose its place in the lanes on every draw.
  patch(box, rows);

  // Hour marks: every hour, or every two or three when the lanes are narrow.
  const width = box.querySelector('.track')?.clientWidth ?? 600;
  const marks = [];
  const perMark = Math.max(1, Math.ceil((total / hour) * (64 / Math.max(width, 1))));
  for (let mark = Math.ceil(start / hour) * hour; mark < now; mark += hour) {
    const h = Math.round(mark / hour);
    if (h % perMark !== 0) continue;
    const at = (mark - start) / total;
    const label = el('span', { text: clock(mark) });
    label.style.left = pct(mark);
    if (at < 0.04) label.style.transform = 'none';
    marks.push(label);
  }
  const end = el('span', { class: 'end', text: t.now.toLowerCase() });
  end.style.left = '100%';
  hours.replaceChildren(...marks, end);
  // A mark that would touch the word "now" is left out, measured in pixels: a fixed share of the width is not enough on
  // a phone, where "06:00" and "now" take a big part of a short lane.
  const nowLeft = end.getBoundingClientRect().left;
  for (const label of marks) if (label.getBoundingClientRect().right > nowLeft - 8) label.remove();
}
