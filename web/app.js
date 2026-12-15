// Provisional page: the terminal list, the flow tree of the one you click, what the terminals ask you (answer it
// here) and a small form to open a terminal. The final design comes in a later stage.
// Text is set with textContent only (Trusted Types is on). Every write sends the CSRF token.
const statusLine = document.getElementById('status');
const waitingLine = document.getElementById('waiting');
const list = document.getElementById('terminals');
const flowTitle = document.getElementById('flow-title');
const flowList = document.getElementById('flow');
const waitsBox = document.getElementById('waits');
const notice = document.getElementById('notice');
const openBox = document.getElementById('open');
const openForm = document.getElementById('open-form');

const WAITING = new Set(['needs_permission', 'asking', 'plan_pending', 'waits_in_terminal']);
const terminals = new Map();
const flows = new Map();
const waits = new Map();
let csrf = '';
let can = { answer: false, open: false };
let folders = [];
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

function say(text) {
  notice.hidden = text === '';
  notice.textContent = text;
}

/** POST JSON with the CSRF token; returns { ok, body }. */
async function send(path, payload) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Atalaya-CSRF': csrf },
    body: JSON.stringify(payload),
  });
  const body = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, body };
}

async function answer(wait, payload) {
  const result = await send(`/api/waits/${wait.id}/answer`, payload);
  if (result.ok) return say('Answered.');
  say(result.status === 409 ? 'That question was already answered, probably in its terminal.' : (result.body.message ?? 'Could not answer.'));
}

function button(label, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}

function questionControls(wait) {
  const box = document.createElement('div');
  const inputs = [];
  for (const [index, q] of (wait.questions ?? []).entries()) {
    const fieldset = document.createElement('fieldset');
    const legend = document.createElement('legend');
    legend.textContent = q.question;
    fieldset.append(legend);
    const picks = [];
    for (const [i, option] of q.options.entries()) {
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.type = q.multiSelect ? 'checkbox' : 'radio';
      input.name = `q${index}`;
      input.value = option.label;
      input.id = `${wait.id}-${index}-${i}`;
      label.htmlFor = input.id;
      label.append(input, ` ${option.label}${option.description ? `: ${option.description}` : ''}`);
      fieldset.append(label, document.createElement('br'));
      picks.push(input);
    }
    const other = document.createElement('input');
    other.type = 'text';
    other.placeholder = 'Something else';
    other.setAttribute('aria-label', `Other answer to: ${q.question}`);
    fieldset.append(other);
    inputs.push({ question: q.question, picks, other });
    box.append(fieldset);
  }
  box.append(
    button('Send answers', () => {
      const answers = {};
      for (const { question, picks, other } of inputs) {
        const chosen = picks.filter((p) => p.checked).map((p) => p.value);
        answers[question] = other.value.trim() !== '' ? other.value.trim() : chosen.join(', ');
      }
      void answer(wait, { decision: 'answer', answers });
    }),
  );
  return box;
}

function renderWaits() {
  waitsBox.replaceChildren();
  waitsBox.hidden = waits.size === 0;
  for (const wait of waits.values()) {
    const card = document.createElement('section');
    card.className = 'wait';
    const where = terminals.get(wait.terminalId);
    const head = document.createElement('h3');
    head.textContent = `${where ? where.name : 'A terminal'}: ${wait.title}`;
    const summary = document.createElement('p');
    summary.textContent = wait.summary;
    card.append(head, summary);
    if (wait.detail) {
      const pre = document.createElement('pre');
      pre.textContent = wait.detail;
      card.append(pre);
    }
    if (!can.answer) {
      waitsBox.append(card);
      continue;
    }
    if (wait.kind === 'permission') {
      const why = document.createElement('input');
      why.type = 'text';
      why.placeholder = 'Reason (optional)';
      why.setAttribute('aria-label', 'Reason for denying');
      card.append(
        button('Allow this once', () => void answer(wait, { decision: 'allow' })),
        button('Deny', () => void answer(wait, { decision: 'deny', message: why.value })),
        why,
      );
    } else if (wait.kind === 'plan') {
      const changes = document.createElement('input');
      changes.type = 'text';
      changes.placeholder = 'Changes you want';
      changes.setAttribute('aria-label', 'Changes you want in the plan');
      card.append(
        button('Approve the plan', () => void answer(wait, { decision: 'approve_plan' })),
        button('Ask for changes', () => void answer(wait, { decision: 'change_plan', message: changes.value })),
        changes,
      );
    } else card.append(questionControls(wait));
    waitsBox.append(card);
  }
}

function renderOpen() {
  openBox.hidden = !can.open;
  if (!can.open || openForm.dataset.ready === 'yes') return;
  const select = document.getElementById('open-folder');
  select.replaceChildren();
  for (const folder of folders) {
    const option = document.createElement('option');
    option.value = folder.id;
    option.textContent = folder.name;
    select.append(option);
  }
  openForm.dataset.ready = 'yes';
}

async function loadFolders() {
  if (!can.open) return;
  const response = await fetch('/api/folders');
  if (response.ok) folders = (await response.json()).folders;
  renderOpen();
}

openForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = new FormData(openForm);
  const payload = { folderId: form.get('folderId'), name: form.get('name'), task: form.get('task') };
  if (form.get('subfolder')) payload.subfolder = form.get('subfolder');
  const result = await send('/api/terminals', payload);
  say(result.ok ? `Opened ${payload.name}. It will show up in the list.` : (result.body.message ?? 'Could not open it.'));
});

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
  renderWaits();
  renderOpen();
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
    csrf = (await response.json()).csrf;
  } else {
    const response = await fetch('/api/session');
    if (!response.ok) return show('Open Atalaya from the link the command printed.');
    csrf = (await response.json()).csrf;
  }
  const load = (snapshot) => {
    demo = snapshot.demo;
    health = snapshot.health;
    terminals.clear();
    for (const t of snapshot.terminals) terminals.set(t.id, t);
    flows.clear();
    for (const [id, nodes] of Object.entries(snapshot.flows ?? {})) flows.set(id, nodes);
    waits.clear();
    for (const wait of snapshot.waits ?? []) waits.set(wait.id, wait);
    const couldOpen = can.open;
    can = snapshot.can ?? can;
    if (can.open && !couldOpen) void loadFolders();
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
  events.addEventListener('wait', (e) => {
    const wait = JSON.parse(e.data);
    waits.set(wait.id, wait);
    render();
  });
  events.addEventListener('wait_closed', (e) => {
    const closed = JSON.parse(e.data);
    waits.delete(closed.id);
    if (closed.outcome === 'terminal') say('A question was answered in its terminal.');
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
