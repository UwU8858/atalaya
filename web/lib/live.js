// @ts-check
import { terminals, flows, lanes, waits, notices, answered, waitEls, T, ui } from './state.js';
import { say } from './dom.js';
import { saveCsrf, get } from './api.js';
import { render, pickDefault } from './render.js';
import { compare } from './compare-host.js';

export function load(snapshot) {
  ui.demo = snapshot.demo;
  ui.health = snapshot.health;
  terminals.clear();
  for (const t of snapshot.terminals) terminals.set(t.id, t);
  flows.clear();
  for (const [id, nodes] of Object.entries(snapshot.flows ?? {})) flows.set(id, nodes);
  lanes.clear();
  for (const [id, segments] of Object.entries(snapshot.history ?? {})) lanes.set(id, [...segments]);
  waits.clear();
  for (const wait of snapshot.waits ?? []) waits.set(wait.id, wait);
  notices.clear();
  for (const notice of snapshot.notices ?? []) notices.set(notice.id, notice);
  if ((snapshot.can?.answer ?? false) !== ui.can.answer) waitEls.clear();
  ui.can = snapshot.can ?? ui.can;
  if (snapshot.compare) compare.setSummary(snapshot.compare);
  pickDefault();
  render();
}

let events = null;
let downTimer = 0;

export function live() {
  clearTimeout(downTimer);
  if (ui.conn !== 'live') {
    ui.conn = 'live';
    render();
  }
}

export function listen() {
  events?.close();
  // An EventSource cannot set headers: the token goes in the query (it only travels to this same server).
  events = new EventSource(`/api/events?csrf=${encodeURIComponent(ui.csrf)}`);
  events.addEventListener('open', live);
  events.addEventListener('snapshot', (e) => {
    ui.conn = 'live';
    load(JSON.parse(e.data));
  });
  events.addEventListener('terminal', (e) => {
    const change = JSON.parse(e.data);
    if (change.removed) {
      terminals.delete(change.id);
      flows.delete(change.id);
      lanes.delete(change.id);
    } else {
      const before = terminals.get(change.id);
      terminals.set(change.id, { ...before, ...change.changes });
      const state = change.changes.state;
      if (state !== undefined && state !== before?.state) {
        const lane = lanes.get(change.id) ?? [];
        lane.push({ state, fromMs: change.changes.sinceMs ?? Date.now() });
        lanes.set(change.id, lane);
      }
    }
    pickDefault();
    render();
  });
  events.addEventListener('health', (e) => {
    ui.health = JSON.parse(e.data).health;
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
    if (closed.outcome === 'terminal' && !answered.has(closed.id) && !ui.demo) say(T().answeredInTerminal);
    answered.delete(closed.id);
    render();
  });
  events.addEventListener('notices', (e) => {
    notices.clear();
    for (const notice of JSON.parse(e.data)) notices.set(notice.id, notice);
    render();
  });
  events.addEventListener('compare', (e) => {
    compare.setSummary(JSON.parse(e.data));
  });
  events.addEventListener('flow', (e) => {
    const change = JSON.parse(e.data);
    if (change.removed || change.nodes.length === 0) flows.delete(change.id);
    else flows.set(change.id, change.nodes);
    render();
  });
  events.addEventListener('shutdown', () => {
    events.close();
    ui.conn = 'stopped';
    render();
  });
  events.addEventListener('error', () => {
    if (ui.conn === 'stopped') return;
    if (events.readyState === EventSource.CLOSED) {
      // The server said no (a restart forgets every session) or is gone: find out which.
      void recheck();
      return;
    }
    if (ui.conn !== 'reconnecting' && ui.conn !== 'down') {
      ui.conn = 'reconnecting';
      render();
      clearTimeout(downTimer);
      downTimer = setTimeout(() => {
        if (ui.conn === 'reconnecting') {
          ui.conn = 'down';
          render();
        }
      }, 15_000);
    }
  });
}

async function recheck() {
  try {
    const response = await get('/api/session');
    if (response.status === 401 || response.status === 403) {
      // Atalaya was restarted (a restart forgets every session): what the page shows belongs to the run that ended, so it
      // is taken away instead of being left looking alive, with buttons that would only say "open the link".
      ui.conn = 'restarted';
      for (const map of [terminals, flows, lanes, waits, notices, answered, waitEls]) map.clear();
      render();
      return;
    }
    listen();
  } catch {
    ui.conn = 'down';
    render();
    setTimeout(() => void recheck(), 5000);
  }
}

export async function enter() {
  const match = /^#k=([A-Za-z0-9_-]+)$/.exec(location.hash);
  if (match) {
    // The key leaves the address bar right away.
    history.replaceState(null, '', location.pathname);
    const response = await fetch('/api/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: match[1] }),
    });
    if (!response.ok) {
      ui.conn = 'usedlink';
      return render();
    }
    saveCsrf((await response.json()).csrf);
  } else {
    // Same tab, no link: the token is the one kept from the key exchange. A new tab has none and needs the link.
    const response = ui.csrf === '' ? null : await get('/api/session');
    if (response === null || !response.ok) {
      ui.conn = 'nosession';
      return render();
    }
  }
  const state = await get('/api/state');
  if (!state.ok) {
    ui.conn = 'nosession';
    return render();
  }
  ui.conn = 'live';
  load(await state.json());
  listen();
}

export function start() {
  render();
  enter().catch(() => {
    ui.conn = 'down';
    render();
    setTimeout(start, 5000);
  });
}
