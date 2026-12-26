// @ts-check
import { COMPACT, RANK, WAITING, terminals, flows, notices, waits, waitEls, T, ui } from './state.js';
import { $, el, ago, stateName } from './dom.js';
import { waitElement, attachRow } from './asks.js';
import { choose } from './render.js';

export function ordered() {
  return [...terminals.values()].sort((a, b) => {
    const ra = RANK[a.state] ?? 4;
    const rb = RANK[b.state] ?? 4;
    if (ra !== rb) return ra - rb;
    // Waiting: the one waiting longest first. Otherwise: the most recent change first.
    return ra === 0 ? a.sinceMs - b.sinceMs : b.sinceMs - a.sinceMs;
  });
}

function flowStats(id) {
  const nodes = flows.get(id) ?? [];
  let workflows = 0;
  let agents = 0;
  for (const n of nodes) {
    if (n.kind === 'workflow') workflows++;
    else if (n.kind === 'subagent' || n.kind === 'workflow_agent') agents++;
  }
  return { workflows, agents, root: nodes.find((n) => n.parentId === null) };
}

/** A hook reaches Atalaya a moment after the terminal starts waiting: only after this long is it taken as "no hook". */
const HOOK_GRACE_MS = 4_000;

// Two lines the server writes itself (in English) about what a terminal waits for: the page says them in its language.
const WAITS_FOR_TOOL = 'Waiting for permission to use ';
const WAITS_FOR_AGENT = 'A subagent waits for permission: ';

/** The last line of a terminal, in the language of the page when it is one of the server's own sentences. */
export function lastLineOf(term) {
  const line = term.lastLine ?? '';
  if (term.state !== 'needs_permission' && term.state !== 'plan_pending') return line;
  if (line.startsWith(WAITS_FOR_TOOL)) return T().waitsForTool(line.slice(WAITS_FOR_TOOL.length));
  if (line.startsWith(WAITS_FOR_AGENT)) return T().waitsForAgent(line.slice(WAITS_FOR_AGENT.length));
  return line;
}

/** A terminal whose Node is too old gets a line saying so: its hooks do nothing, so it cannot be answered from here. */
export function card(term) {
  const item = baseCard(term);
  const notice = notices.get(term.id);
  if (notice !== undefined) {
    item.classList.remove('compact');
    item.append(el('p', { class: 'note warnbar node-old', role: 'note', k: `node-old-${term.id}`, text: T().nodeOld(notice.node) }));
  }
  return item;
}

function baseCard(term) {
  const t = T();
  const isSel = term.id === ui.selected;
  const own = [...waits.values()].filter((w) => w.terminalId === term.id);
  const pick = el(
    'button',
    {
      type: 'button',
      class: 'pick',
      k: `pick-${term.id}`,
      'aria-current': isSel ? 'true' : null,
      'aria-label': t.showFlow(`${term.name} (${term.project})`),
      on: { click: () => choose(term.id) },
    },
    // The full words as a tooltip too: on a narrow screen a long name or project is cut.
    el('span', { class: 'name', text: term.name, title: term.name }),
    el('span', { class: 'proj', text: term.project, title: term.project || null }),
  );
  if (COMPACT.has(term.state) && own.length === 0) {
    return el(
      'li',
      { class: `card compact${isSel ? ' sel' : ''}` },
      el(
        'div',
        { class: 'row1' },
        el('span', { class: `dot ${term.state}`, 'aria-hidden': 'true' }),
        pick,
        el('span', { class: 'when', text: t.stateAgo(stateName(term.state), ago(term.sinceMs)) }),
      ),
    );
  }
  const item = el(
    'li',
    { class: `card${isSel ? ' sel' : ''}${own.length > 0 || term.state === 'waits_in_terminal' ? ' has-ask' : ''}` },
    el('div', { class: 'row1' }, pick, el('span', { class: `pill ${term.state}`, text: stateName(term.state) })),
  );
  if (own.length > 0) {
    for (const wait of own) item.append(waitElement(wait));
    return item;
  }
  if (term.state === 'waits_in_terminal') {
    item.append(el('div', { class: 'ask' }, el('div', { class: 'ask-box' }, el('p', { class: 'ask-title', text: t.inTerminal }), attachRow(term))));
    return item;
  }
  if (WAITING.has(term.state) && Date.now() - term.sinceMs >= HOOK_GRACE_MS) {
    // It waits for you, but its hook never reached Atalaya (the plugin is not loaded in that terminal, or it could not
    // run): there are no buttons to show, so the card says where to answer and why. A terminal with an old Node already
    // has its own line about it (see `card`).
    const what = lastLineOf(term);
    const why = !ui.can.answer && !ui.demo ? t.viewOnly : notices.has(term.id) ? null : t.noHooks;
    item.classList.add('has-ask');
    item.append(el('div', { class: 'ask' }, el('div', { class: 'ask-box' }, what ? el('p', { class: 'ask-title', text: what }) : null, why ? el('p', { class: 'note', k: `no-hooks-${term.id}`, text: why }) : null, attachRow(term))));
    return item;
  }
  const stats = flowStats(term.id);
  const what = stats.workflows + stats.agents > 0 ? t.flowSummary(stats.workflows, stats.agents) : lastLineOf(term);
  const since = term.state === 'working' ? t.since(ago(stats.root?.startedMs ?? term.sinceMs)) : t.ago(ago(term.sinceMs));
  item.append(el('p', { class: 'line', text: what ? `${what}, ${since}` : since }));
  return item;
}

export function renderList() {
  const t = T();
  const list = $('terminals');
  const all = ordered();
  // Wait blocks whose wait closed are dropped; the others are reused (they keep what you typed).
  for (const id of waitEls.keys()) if (!waits.has(id)) waitEls.delete(id);
  list.replaceChildren(...all.map(card));
  const empty = $('list-empty');
  const showEmpty = all.length === 0 && (ui.conn === 'live' || ui.conn === 'connecting') && ui.health !== 'starting' && ui.health !== 'no_claude';
  empty.hidden = !showEmpty;
  list.hidden = all.length === 0;
  list.parentElement.hidden = all.length === 0 && !showEmpty;
  if (showEmpty) {
    $('list-empty-title').textContent = t.emptyTitle;
    $('list-empty-text').textContent = ui.can.open ? t.emptyText : t.emptyTextNoOpen;
    const code = $('list-empty-code');
    code.hidden = false;
    code.textContent = 'claude';
  }
}
