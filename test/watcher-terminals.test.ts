// Contract tests of the terminal list: invented `claude agents --json --all` answers (the shape of Claude Code
// 2.1.347) go in; the eight states, the events and the guards come out.
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { TerminalEvent } from '../src/shared/api.ts';
import { TERMINAL_STATES, type TerminalState } from '../src/shared/state.ts';
import { readAgents } from '../src/watcher/agents.ts';
import type { RegistryEntry } from '../src/watcher/registry.ts';
import { Terminals, type TranscriptFacts } from '../src/watcher/terminals.ts';

const NOW = 1_800_000_000_000;
const id = (n: number): string => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;

/** What `claude agents --json --all` prints for one session. */
function entry(n: number, fields: object): object {
  return { pid: 1000 + n, cwd: `/work/project-${String(n)}`, kind: 'interactive', startedAt: NOW - 60_000, sessionId: id(n), name: `terminal-${String(n)}`, ...fields };
}

let events: TerminalEvent[] = [];
let now = NOW;
let busyWork = new Set<string>();
let plans = new Set<string>();
let lines = new Map<string, string>();
let terminals: Terminals;

beforeEach(() => {
  events = [];
  now = NOW;
  busyWork = new Set();
  plans = new Set();
  lines = new Map();
  const facts: TranscriptFacts = { hasLiveWork: (sid) => busyWork.has(sid), terminalLine: (sid) => lines.get(sid) ?? null, planPending: (sid) => plans.has(sid) };
  terminals = new Terminals({
    now: () => now,
    onChange: (event) => events.push(event),
    gitInfo: (cwd) => ({ project: cwd === null ? null : cwd.split('/').pop() ?? null, branch: 'main', isolatedWorktree: false }),
    facts,
  });
});

function ask(list: object[], registry: RegistryEntry[] = [], ts = now): void {
  const reading = readAgents(JSON.stringify(list));
  assert.ok(reading);
  terminals.applyQuery(reading, new Map(registry.map((r) => [r.sessionId, r])), ts);
}

function regEntry(n: number, fields: Partial<RegistryEntry>): RegistryEntry {
  return { pid: 1000 + n, sessionId: id(n), kind: 'interactive', status: 'idle', waitingFor: null, entrypoint: 'cli', name: `terminal-${String(n)}`, cwd: `/work/project-${String(n)}`, procStart: '1', statusUpdatedAt: now + 1, startedAt: NOW - 60_000, version: '2.1.347', ...fields };
}

const stateOf = (n: number): TerminalState | undefined => terminals.list().find((t) => t.id === id(n))?.state;

describe('the eight states', () => {
  it('classifies one terminal of each kind from invented `agents` answers', () => {
    ask([
      entry(1, { status: 'busy', state: 'working' }),
      entry(2, { status: 'waiting', state: 'blocked', waitingFor: 'permission prompt' }),
      entry(3, { status: 'waiting', state: 'blocked', waitingFor: 'input needed' }),
      entry(4, { status: 'waiting', state: 'blocked', waitingFor: 'permission prompt' }),
      entry(5, { status: 'waiting', state: 'blocked', waitingFor: 'dialog open' }),
      entry(6, { status: 'idle', state: 'working' }),
      entry(7, { kind: 'background', id: id(7).slice(0, 8), state: 'stopped', pid: undefined }),
      entry(8, { kind: 'background', id: id(8).slice(0, 8), state: 'failed', pid: undefined }),
    ]);
    plans.add(id(4));
    terminals.reclassify(id(4));
    assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8].map(stateOf), ['working', 'needs_permission', 'asking', 'plan_pending', 'waits_in_terminal', 'ready', 'stopped', 'failed']);
    // Every one of the eight states of the contract is covered, and none is "unknown".
    const covered = new Set(terminals.list().map((t) => t.state));
    assert.deepEqual([...covered].sort(), TERMINAL_STATES.filter((s) => s !== 'unknown').sort());
  });

  it('status wins over state: after Esc Claude Code leaves state=working with status=idle', () => {
    ask([entry(1, { status: 'idle', state: 'working' })]);
    assert.equal(stateOf(1), 'ready');
  });

  it('an idle terminal whose workflow or subagent still runs is working', () => {
    busyWork.add(id(1));
    ask([entry(1, { status: 'idle', state: 'working' })]);
    assert.equal(stateOf(1), 'working');
    busyWork.delete(id(1));
    terminals.reclassify(id(1));
    assert.equal(stateOf(1), 'ready');
  });

  it('shows "unknown", not a guess, for a status it has never seen', () => {
    ask([entry(1, { status: 'hovering', state: 'working' })]);
    assert.equal(stateOf(1), 'unknown');
  });
});

describe('what the list carries', () => {
  it('name, project, branch, last line and since when', () => {
    lines.set(id(1), 'Reading the changelog');
    ask([entry(1, { status: 'busy' })], [regEntry(1, { status: 'busy', statusUpdatedAt: NOW - 5_000 })]);
    const [view] = terminals.list();
    assert.deepEqual(view, { id: id(1), name: 'terminal-1', project: 'project-1', branch: 'main', state: 'working', sinceMs: NOW - 5_000, lastLine: 'Reading the changelog' });
  });

  it('names a terminal after its folder when it has no name', () => {
    ask([entry(2, { status: 'idle', name: undefined })]);
    assert.equal(terminals.list()[0]?.name, 'project-2');
  });
});

describe('events', () => {
  it('sends every field the first time, then only what changed, and nothing when nothing changed', () => {
    ask([entry(1, { status: 'busy' })]);
    assert.equal(events.length, 1);
    assert.deepEqual(Object.keys(events[0]?.changes ?? {}).sort(), ['branch', 'id', 'lastLine', 'name', 'project', 'sinceMs', 'state']);
    now += 10_000;
    ask([entry(1, { status: 'busy' })]);
    assert.equal(events.length, 1, 'same answer, no event');
    now += 10_000;
    ask([entry(1, { status: 'idle' })]);
    assert.equal(events.length, 2);
    assert.deepEqual(Object.keys(events[1]?.changes ?? {}).sort(), ['sinceMs', 'state']);
    assert.equal(events[1]?.changes.state, 'ready');
  });

  it('reports a terminal that is gone, but not after a single empty answer', () => {
    ask([entry(1, { status: 'busy' }), entry(2, { status: 'idle' })]);
    events.length = 0;
    ask([]);
    assert.equal(terminals.list().length, 2, 'one empty answer is not believed');
    assert.equal(events.length, 0);
    ask([]);
    assert.equal(terminals.list().length, 0);
    assert.deepEqual(events.map((e) => e.removed), [true, true]);
  });

  it('a terminal that vanishes from a normal answer is removed at once', () => {
    ask([entry(1, { status: 'busy' }), entry(2, { status: 'idle' })]);
    events.length = 0;
    ask([entry(2, { status: 'idle' })]);
    assert.deepEqual(events, [{ id: id(1), changes: {}, removed: true }]);
  });
});

describe('the registry hint', () => {
  it('a hint newer than the last answer changes the state at once; the next answer has the last word', () => {
    ask([entry(1, { status: 'busy' })]);
    now += 2_000;
    assert.equal(terminals.applyHint(regEntry(1, { status: 'waiting', waitingFor: 'permission prompt', statusUpdatedAt: now - 500 })), true);
    assert.equal(stateOf(1), 'needs_permission');
    assert.equal(terminals.list()[0]?.sinceMs, now - 500);
    now += 5_000;
    ask([entry(1, { status: 'idle' })]);
    assert.equal(stateOf(1), 'ready');
  });

  it('a hint older than the last answer is ignored, and so is one for a terminal nobody listed', () => {
    ask([entry(1, { status: 'busy' })], [], NOW);
    assert.equal(terminals.applyHint(regEntry(1, { status: 'idle', statusUpdatedAt: NOW - 1_000 })), false);
    assert.equal(stateOf(1), 'working');
    assert.equal(terminals.applyHint(regEntry(5, { status: 'busy' })), false);
    assert.equal(terminals.knows(id(5)), false);
  });

  it('the registry word "shell" counts as busy', () => {
    ask([entry(1, { status: 'idle' })]);
    now += 1_000;
    terminals.applyHint(regEntry(1, { status: 'shell', statusUpdatedAt: now }));
    assert.equal(stateOf(1), 'working');
  });
});

describe('what the lookout asks of the list', () => {
  it('tells which processes to check, which sessions to follow and whether somebody waits', () => {
    ask([entry(1, { status: 'busy' }), entry(2, { status: 'waiting', waitingFor: 'input needed' })], [regEntry(1, { procStart: '77' })]);
    assert.deepEqual(terminals.processes().map((p) => [p.pid, p.procStart]), [[1001, '77'], [1002, null]]);
    assert.deepEqual(terminals.sessions().map((s) => s.cwd), ['/work/project-1', '/work/project-2']);
    assert.equal(terminals.hasWaiting(), true);
  });
});

describe('name, project and branch are text other programs chose', () => {
  it('they reach the page cleaned: no characters that reorder or hide text, no secrets, one line', () => {
    const RLO = '\u202e';
    const sneaky = new Terminals({
      now: () => now,
      onChange: () => undefined,
      // A cloned repository names its own branch: this one tries to show "main" followed by a reversed file name.
      gitInfo: () => ({ project: `shop\u200b\u{e0041}`, branch: `main${RLO}fdp.exe`, isolatedWorktree: false }),
      facts: { hasLiveWork: () => false, terminalLine: () => null },
    });
    const reading = readAgents(JSON.stringify([entry(1, { status: 'idle', name: `deploy${RLO}\n token=${'ab12'.repeat(3)}` })]));
    assert.ok(reading);
    sneaky.applyQuery(reading, new Map(), now);
    const [view] = sneaky.list();
    assert.equal(view?.name, 'deploy token=[hidden]');
    assert.equal(view.project, 'shop');
    assert.equal(view.branch, 'mainfdp.exe');
  });
});
