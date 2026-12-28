// @ts-check
import { terminals, flows, T, ui } from './state.js';
import { $, el, clock, patch, span, stateName } from './dom.js';
import { attachRow } from './asks.js';
import { lastLineOf } from './list.js';

function nodeState(n) {
  const fn = T().node[n.state] ?? T().node.unknown;
  if (n.state === 'working') return fn(n.startedMs === null ? '' : span(Date.now() - n.startedMs));
  if (n.state === 'done' || n.state === 'failed') return fn(n.startedMs !== null && n.endedMs !== null ? span(n.endedMs - n.startedMs) : '');
  return fn();
}

function eventRow(time, markClass, live, ...body) {
  return el(
    'li',
    { class: 'ev' },
    el('span', { class: 'ev-time', text: time }),
    el('span', { class: 'ev-mark', 'aria-hidden': 'true' }, el('span', { class: `${markClass}${live ? ' live' : ''}` })),
    el('div', { class: 'ev-body' }, ...body),
  );
}

export function renderDetail() {
  const t = T();
  const body = $('detail-body');
  const term = ui.selected === null ? undefined : terminals.get(ui.selected);
  if (term === undefined) {
    // Its own name ("The flow"), not the one of the list next to it: two places called the same are hard to tell apart.
    patch(body, [el('h2', { id: 'detail-title', class: 'sr', text: t.flowTitle }), el('p', { class: 'det-empty', text: terminals.size === 0 ? t.noTerminalsDetail : t.pickOne })]);
    return;
  }
  const head = el(
    'div',
    { class: 'det-head' },
    el('h2', { id: 'detail-title', text: term.name, dir: 'auto' }),
    el('span', { class: 'proj', text: t.branch(term.project, term.branch) }),
    el('span', { class: `pill ${term.state}`, text: stateName(term.state) }),
  );
  const parts = [head];
  if (term.lastLine) parts.push(el('p', { class: 'det-line' }, `${t.lastLine} `, el('b', { text: lastLineOf(term) })));

  const nodes = flows.get(term.id) ?? [];
  const root = nodes.find((n) => n.parentId === null);
  if (root === undefined) parts.push(el('p', { class: 'det-empty', text: t.noFlow }));
  else {
    const children = new Map();
    for (const n of nodes) {
      if (n.parentId === null) continue;
      if (!children.has(n.parentId)) children.set(n.parentId, []);
      children.get(n.parentId).push(n);
    }
    const byStart = (a, b) => (a.startedMs ?? 0) - (b.startedMs ?? 0);
    const timeline = el('ol', { class: 'tl' });
    timeline.append(eventRow(root.startedMs === null ? '' : clock(root.startedMs), 'n-start', false, el('p', { class: 'ev-title', text: t.started })));
    for (const n of (children.get(root.id) ?? []).sort(byStart)) {
      const time = n.startedMs === null ? '' : clock(n.startedMs);
      const live = n.state === 'working';
      if (n.kind === 'workflow') {
        const kids = el('ul', { class: 'kids' });
        // Each level is drawn further in (up to five), and a screen reader is told whose agent it is.
        const walk = (parentId, depth, parentLabel) => {
          for (const k of (children.get(parentId) ?? []).sort(byStart)) {
            const item = el(
              'li',
              { class: `kid${depth > 0 ? ' nested' : ''}` },
              el('span', { class: 'kid-name' }, k.label, depth > 0 ? el('span', { class: 'sr', text: `, ${t.under(parentLabel)}` }) : null),
                el('span', { class: `kid-state s-${k.state}`, text: nodeState(k) }),
                k.lastLine ? el('span', { class: 'kid-text', text: k.lastLine }) : null,
            );
            if (depth > 0) item.style.setProperty('--depth', String(Math.min(depth, 5)));
            kids.append(item);
            walk(k.id, depth + 1, k.label);
          }
        };
        walk(n.id, 0, n.label);
        const count = kids.children.length;
        timeline.append(
          eventRow(
            time,
            `n-${n.state}`,
            live,
            el('p', { class: 'ev-title' }, el('span', { class: 'kind', text: `${t.workflow} ` }), n.label),
            el('p', { class: 'ev-text', text: n.state === 'working' ? t.agentsInParallel(count) : nodeState(n) }),
            count > 0 ? kids : null,
          ),
        );
      } else {
        timeline.append(
          eventRow(
            time,
            `n-${n.state}`,
            live,
            el('p', { class: 'ev-title' }, el('span', { class: 'kind', text: `${t.subagent}: ` }), n.label),
            el('p', { class: 'ev-text', text: [nodeState(n), n.lastLine].filter(Boolean).join('. ') }),
          ),
        );
      }
    }
    timeline.append(eventRow(clock(Date.now()), 'n-now', false, el('p', { class: 'ev-now', text: t.nowState(stateName(term.state)) })));
    parts.push(timeline);
  }
  if (term.state !== 'stopped' && term.state !== 'waits_in_terminal') parts.push(el('div', { class: 'det-foot' }, el('p', { text: t.attachHint }), attachRow(term)));
  patch(body, parts);
}
