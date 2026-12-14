// Placeholder page for the secure server stage: exchanges the start key, then shows live state.
// The real interface comes later. Text is set with textContent only (Trusted Types is on).
const statusLine = document.getElementById('status');
const list = document.getElementById('terminals');

function show(text) {
  statusLine.textContent = text;
}

function render(terminals) {
  list.replaceChildren();
  for (const t of terminals) {
    const item = document.createElement('li');
    item.dataset.id = t.id;
    item.textContent = `${t.name} (${t.project}${t.branch ? ` / ${t.branch}` : ''})`;
    const state = document.createElement('span');
    state.className = 'state';
    state.textContent = t.state;
    item.append(state);
    list.append(item);
  }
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
  const state = await (await fetch('/api/state')).json();
  show(state.demo ? 'Demo data: every terminal is invented.' : 'Connected.');
  const byId = new Map(state.terminals.map((t) => [t.id, t]));
  render([...byId.values()]);
  const events = new EventSource('/api/events');
  events.addEventListener('terminal', (e) => {
    const change = JSON.parse(e.data);
    byId.set(change.id, { ...byId.get(change.id), ...change.changes });
    render([...byId.values()]);
  });
  events.addEventListener('snapshot', (e) => {
    byId.clear();
    for (const t of JSON.parse(e.data).terminals) byId.set(t.id, t);
    render([...byId.values()]);
  });
}

enter().catch(() => show('Could not reach Atalaya.'));
