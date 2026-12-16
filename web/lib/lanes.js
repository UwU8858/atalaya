// @ts-check
import { lanes, terminals, T, ui } from './state.js';
import { $, el, button, clock, stateName } from './dom.js';
import { choose } from './render.js';

export function laneOrder() {
  return [...terminals.values()].sort((a, b) => (lanes.get(a.id)?.[0]?.fromMs ?? a.sinceMs) - (lanes.get(b.id)?.[0]?.fromMs ?? b.sinceMs));
}

export function renderLanes() {
  const t = T();
  const now = Date.now();
  const list = laneOrder();
  const box = $('lanes');
  const hours = $('hours');
  box.replaceChildren();
  hours.replaceChildren();
  $('lanes-empty').hidden = list.length > 0;
  if (list.length === 0) $('lanes-empty').textContent = t.lanesEmpty;
  hours.parentElement.hidden = list.length === 0;
  if (list.length === 0) return;
  // The window: from the hour before the first stretch (at least one hour, at most twelve) until now.
  let first = now;
  for (const term of list) first = Math.min(first, lanes.get(term.id)?.[0]?.fromMs ?? term.sinceMs);
  const hour = 3600_000;
  const start = Math.max(now - 12 * hour, Math.min(now - hour, Math.floor(first / hour) * hour));
  const total = now - start;
  const pct = (ms) => `${(((ms - start) / total) * 100).toFixed(3)}%`;

  for (const term of list) {
    const segments = lanes.get(term.id) ?? [{ state: term.state, fromMs: term.sinceMs }];
    const track = el('div', { class: 'track', 'aria-hidden': 'true' });
    segments.forEach((seg, i) => {
      const from = Math.max(seg.fromMs, start);
      const to = Math.min(now, segments[i + 1]?.fromMs ?? now);
      if (to <= from) return;
      const bar = el('i', { class: `seg st-${seg.state}` });
      bar.style.left = pct(from);
      bar.style.width = `${(((to - from) / total) * 100).toFixed(3)}%`;
      track.append(bar);
    });
    const nowLine = el('span', { class: 'now' });
    nowLine.style.left = '100%';
    track.append(nowLine);
    const last = segments.at(-1) ?? { state: term.state, fromMs: term.sinceMs };
    const nameBtn = button(term.name, () => choose(term.id), { class: 'lane-name', tabIndex: -1, 'aria-hidden': 'true' });
    box.append(
      el(
        'li',
        { class: `lane${term.id === ui.selected ? ' sel' : ''}`, 'aria-current': term.id === ui.selected ? 'true' : null },
        nameBtn,
        track,
        el('span', { class: 'sr', text: t.laneSr(term.name, stateName(last.state).toLowerCase(), clock(last.fromMs)) }),
      ),
    );
  }

  // Hour marks: every hour, or every two or three when the lanes are narrow.
  const width = box.querySelector('.track')?.clientWidth ?? 600;
  const perMark = Math.max(1, Math.ceil((total / hour) * (64 / Math.max(width, 1))));
  for (let mark = Math.ceil(start / hour) * hour; mark < now; mark += hour) {
    const h = Math.round(mark / hour);
    if (h % perMark !== 0) continue;
    const at = (mark - start) / total;
    if (at > 0.88) continue;
    const label = el('span', { text: clock(mark) });
    label.style.left = pct(mark);
    if (at < 0.04) label.style.transform = 'none';
    hours.append(label);
  }
  const end = el('span', { class: 'end', text: t.now.toLowerCase() });
  end.style.left = '100%';
  hours.append(end);
}
