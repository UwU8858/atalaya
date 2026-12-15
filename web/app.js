// Provisional page for the watching stages: the terminal list and, for the one you click, the flow tree
// (main session, subagents, workflows and their agents). The final design comes in a later stage.
// Text is set with textContent only (Trusted Types is on).
const statusLine = document.getElementById('status');
const waitingLine = document.getElementById('waiting');
const list = document.getElementById('terminals');
const flowTitle = document.getElementById('flow-title');
const flowList = document.getElementById('flow');

const WAITING = new Set(['needs_permission', 'asking', 'plan_pending', 'waits_in_terminal']);
const terminals = new Map();
const flows = new Map();
let selected = null;
let health = 'starting';
let demo = false;

function show(text) {
  statusLine.textContent = text;
}

function showHealth() {
  if (demo) return show('Demo data: every terminal is invented.');
  if (health === 'no_claude') return show('Atalaya cannot find the claude program. Install Claude Code and restart Atalaya.');
  if (health === 'failing') return show('Atalaya cannot read the state of your terminals. What you see may be old.');
  show(health === 'starting' ? 'Looking for your terminals...' : terminals.size === 0 ? 'No terminals found.' : 'Connected.');
}

function ago(ms) {
  if (ms === null || ms === undefined) return '';
  const seconds = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  return `${Math.floor(seconds / 3600)}h`;
}

function duration(node) {
  if (node.startedMs === null) return '';
  return `${Math.max(0, Math.round(((node.endedMs ?? Date.now()) - node.startedMs) / 1000))}s`;
}

function renderList() {
  list.replaceChildren();
  const all = [...terminals.values()];
  const waiting = all.filter((t) => WAITING.has(t.state)).length;
  waitingLine.hidden = waiting === 0;
  waitingLine.textContent = `${waiting} waiting for you`;
  for (const t of all) {
    const item = document.createElement('li');
    item.dataset.id = t.id;
    if (t.id === selected) item.setAttribute('aria-current', 'true');
    item.append(`${t.name} (${t.project}${t.branch ? ` / ${t.branch}` : ''})`);
    const state = document.createElement('span');
    state.className = `state state-${t.state}`;
    state.textContent = `${t.state} ${ago(t.sinceMs)}`;
    item.append(state);
    if (t.lastLine) {
      const line = document.createElement('span');
      line.className = 'line';
      line.textContent = t.lastLine;
      item.append(line);
    }
    item.addEventListener('click', () => {
      selected = t.id;
      render();
    });
    list.append(item);
  }
}

function renderTree() {
  flowList.replaceChildren();
  const nodes = selected === null ? undefined : flows.get(selected);
  flowTitle.hidden = nodes === undefined || nodes.length === 0;
  if (nodes === undefined) return;
  const children = new Map();
  for (const n of nodes) {
    const key = n.parentId ?? '';
    if (!children.has(key)) children.set(key, []);
    children.get(key).push(n);
  }
  const build = (parentId) => {
    const ul = document.createElement('ul');
    for (const n of children.get(parentId) ?? []) {
      const li = document.createElement('li');
      li.dataset.node = n.id;
      li.dataset.state = n.state;
      const label = document.createElement('span');
      label.textContent = `${n.kind === 'workflow' ? 'workflow: ' : ''}${n.label} `;
      const state = document.createElement('span');
      state.className = `state node-${n.state}`;
      state.textContent = `${n.state} ${duration(n)}`;
      li.append(label, state);
      if (n.lastLine) {
        const line = document.createElement('span');
        line.className = 'line';
        line.textContent = n.lastLine;
        li.append(line);
      }
      li.append(build(n.id));
      ul.append(li);
    }
    return ul;
  };
  flowList.append(...build('').children);
}

function render() {
  showHealth();
  renderList();
  renderTree();
}

async function enter() {
  const match = /^#k=([A-Za-z0-9_-]+)$/.exec(location.hash);
  if (match) {
    // The key leaves the address bar right away.
    history.replaceState(null, '', location.pathname);
    const response = await fetch('/api/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: match[1] }),
    });
    if (!response.ok) return show('That link was already used. Restart Atalaya to get a new one.');
  } else {
    const response = await fetch('/api/session');
    if (!response.ok) return show('Open Atalaya from the link the command printed.');
  }
  const load = (snapshot) => {
    demo = snapshot.demo;
    health = snapshot.health;
    terminals.clear();
    for (const t of snapshot.terminals) terminals.set(t.id, t);
    flows.clear();
    for (const [id, nodes] of Object.entries(snapshot.flows ?? {})) flows.set(id, nodes);
    if (selected === null || !terminals.has(selected)) selected = flows.size > 0 ? [...flows.keys()][0] : (terminals.keys().next().value ?? null);
    render();
  };
  load(await (await fetch('/api/state')).json());
  const events = new EventSource('/api/events');
  events.addEventListener('snapshot', (e) => load(JSON.parse(e.data)));
  events.addEventListener('terminal', (e) => {
    const change = JSON.parse(e.data);
    if (change.removed) {
      terminals.delete(change.id);
      flows.delete(change.id);
    } else terminals.set(change.id, { ...terminals.get(change.id), ...change.changes });
    if (selected === null) selected = change.id;
    render();
  });
  events.addEventListener('health', (e) => {
    health = JSON.parse(e.data).health;
    render();
  });
  events.addEventListener('flow', (e) => {
    const change = JSON.parse(e.data);
    if (change.nodes.length === 0) flows.delete(change.id);
    else flows.set(change.id, change.nodes);
    render();
  });
  // Elapsed times tick without any event.
  setInterval(render, 5000);
}

enter().catch(() => show('Could not reach Atalaya.'));
