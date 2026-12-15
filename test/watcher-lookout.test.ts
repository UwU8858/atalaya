import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { TerminalEvent } from '../src/shared/api.ts';
import type { ProcessResult } from '../src/util/process.ts';
import { Lookout, type LookoutTimings } from '../src/watcher/lookout.ts';
import { Terminals } from '../src/watcher/terminals.ts';

const SID = '11111111-1111-4111-8111-111111111111';
const SID_2 = '22222222-2222-4222-8222-222222222222';
const FAST: Partial<LookoutTimings> = { minGapMs: 80, groupMs: 20, flapMs: 400, safetyMs: 5_000, processesMs: 50, retryWatchMs: 5_000, registryDebounceMs: 20 };

let root = '';
let terminals: Terminals;
let events: TerminalEvent[] = [];
let lookout: Lookout | null = null;
let answer: () => Promise<ProcessResult | null> = () => Promise.resolve(null);
let asks = 0;
let running = 0;
let maxRunning = 0;
let agents: object[] = [];

const ok = (stdout: string): ProcessResult => ({ code: 0, signal: null, stdout, stderr: '', ms: 5, timedOut: false, truncated: false, error: null });
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function agent(sid: string, pid: number, fields: object): object {
  return { pid, cwd: '/work/demo', kind: 'interactive', startedAt: 1, sessionId: sid, name: 'demo', ...fields };
}

function fakeProc(pid: number, start = '1'): void {
  const dir = path.join(root, 'proc', String(pid));
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'stat'), `${String(pid)} (x) S ${Array.from({ length: 18 }, () => '0').join(' ')} ${start} 0 0\n`);
}

function registry(pid: number, sid: string, fields: object): void {
  const dir = path.join(root, '.claude', 'sessions');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `${String(pid)}.json`), JSON.stringify({ pid, sessionId: sid, kind: 'interactive', name: 'demo', cwd: '/work/demo', procStart: '1', startedAt: 1, statusUpdatedAt: Date.now(), ...fields }));
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'atalaya-test-lookout-'));
  mkdirSync(path.join(root, '.claude', 'sessions'), { recursive: true });
  events = [];
  asks = 0;
  running = 0;
  maxRunning = 0;
  agents = [];
  answer = async () => {
    asks++;
    running++;
    maxRunning = Math.max(maxRunning, running);
    await sleep(15);
    running--;
    return ok(JSON.stringify(agents));
  };
  terminals = new Terminals({ now: Date.now, onChange: (e) => events.push(e), gitInfo: () => ({ project: 'demo', branch: 'main', isolatedWorktree: false }), facts: { hasLiveWork: () => false, terminalLine: () => null } });
});
afterEach(() => {
  lookout?.stop();
  lookout = null;
  rmSync(root, { recursive: true, force: true });
});

function make(extra: Partial<ConstructorParameters<typeof Lookout>[0]> = {}): Lookout {
  lookout = new Lookout({ ask: () => answer(), terminals, claudeDir: path.join(root, '.claude'), now: Date.now, proc: path.join(root, 'proc'), timings: FAST, ...extra });
  return lookout;
}

describe('Lookout', () => {
  it('asks once at start, fills the list and reports ok', async () => {
    fakeProc(101);
    agents = [agent(SID, 101, { status: 'busy' })];
    const l = make();
    l.start();
    await sleep(200);
    assert.equal(asks, 1);
    assert.equal(l.health, 'ok');
    assert.deepEqual(terminals.list().map((t) => t.state), ['working']);
  });

  it('never runs two questions at once and keeps the minimum gap, however many requests come', async () => {
    const l = make();
    l.start();
    const starts: number[] = [];
    const inner = answer;
    answer = () => {
      starts.push(Date.now());
      return inner();
    };
    for (let i = 0; i < 10; i++) l.request('manual', true);
    await sleep(500);
    assert.equal(maxRunning, 1);
    // Ten requests at once became one question plus at most one follow-up, never ten.
    assert.ok(starts.length <= 3, `asked ${String(starts.length)} times`);
    for (let i = 1; i < starts.length; i++) assert.ok((starts[i] ?? 0) - (starts[i - 1] ?? 0) >= 70, 'gap');
  });

  it('applies a registry change as a hint at once and asks soon when somebody starts waiting', async () => {
    fakeProc(101);
    agents = [agent(SID, 101, { status: 'busy' })];
    registry(101, SID, { status: 'busy', statusUpdatedAt: Date.now() - 1000 });
    const l = make();
    l.start();
    await sleep(150);
    const before = asks;
    // The confirmation is slow, so the hint is what shows first.
    const quick = answer;
    answer = async () => {
      await sleep(250);
      return quick();
    };
    agents = [agent(SID, 101, { status: 'waiting', state: 'blocked', waitingFor: 'permission prompt' })];
    registry(101, SID, { status: 'waiting', waitingFor: 'permission prompt', statusUpdatedAt: Date.now() });
    await sleep(120);
    assert.equal(terminals.list()[0]?.state, 'needs_permission', 'the hint is applied before the confirmation');
    await sleep(500);
    assert.ok(asks > before, 'a waiting terminal is confirmed soon');
    assert.equal(terminals.list()[0]?.state, 'needs_permission');
  });

  it('does not ask again for the busy/idle back and forth (it waits for the minute-by-minute question)', async () => {
    fakeProc(101);
    agents = [agent(SID, 101, { status: 'busy' })];
    registry(101, SID, { status: 'busy', statusUpdatedAt: Date.now() - 1000 });
    const l = make({ timings: { ...FAST, flapMs: 5_000 } });
    l.start();
    await sleep(150);
    const before = asks;
    registry(101, SID, { status: 'idle', statusUpdatedAt: Date.now() });
    await sleep(200);
    assert.equal(terminals.list()[0]?.state, 'ready');
    assert.equal(asks, before);
  });

  it('asks when a session it does not know shows up, but only for sessions it accepts', async () => {
    fakeProc(101);
    fakeProc(202);
    agents = [agent(SID, 101, { status: 'busy' })];
    const l = make({ accept: (cwd) => cwd !== null && cwd.startsWith('/work') });
    l.start();
    await sleep(150);
    const before = asks;
    registry(202, SID_2, { status: 'busy', cwd: '/elsewhere/other' });
    await sleep(200);
    assert.equal(asks, before, 'a session outside the filter is ignored');
    registry(202, SID_2, { status: 'busy', cwd: '/work/new' });
    await sleep(250);
    assert.ok(asks > before, 'a new accepted session is checked with `agents`');
  });

  it('asks when a known process dies, once, and not every 5 seconds while the answer still lists it', async () => {
    fakeProc(101);
    agents = [agent(SID, 101, { status: 'busy' })];
    const l = make();
    l.start();
    await sleep(150);
    const before = asks;
    rmSync(path.join(root, 'proc', '101'), { recursive: true });
    await sleep(400);
    const after = asks;
    assert.ok(after > before, 'asked after the process died');
    await sleep(500);
    assert.equal(asks, after, 'and not again');
  });

  it('says so when claude is missing or keeps failing, and recovers', async () => {
    answer = () => Promise.resolve(null);
    const l = make();
    l.start();
    await sleep(150);
    assert.equal(l.health, 'no_claude');
    let calls = 0;
    answer = () => {
      calls++;
      return Promise.resolve({ ...ok('Segmentation fault'), code: 139 });
    };
    for (let i = 0; i < 4; i++) {
      l.request('manual', true);
      await sleep(130);
    }
    assert.ok(calls >= 3);
    assert.equal(l.health, 'failing');
    answer = () => Promise.resolve(ok('[]'));
    l.request('manual', true);
    await sleep(150);
    assert.equal(l.health, 'ok');
    assert.ok(l.stats.failed >= 4);
  });

  it('treats a cut-off or non-JSON answer as a failure, not as "no terminals"', async () => {
    fakeProc(101);
    agents = [agent(SID, 101, { status: 'busy' })];
    const l = make();
    l.start();
    await sleep(120);
    answer = () => Promise.resolve({ ...ok('[{"pid":1'), truncated: true });
    l.request('manual', true);
    await sleep(150);
    assert.equal(terminals.list().length, 1, 'the list stays as it was');
    assert.equal(l.stats.failed, 1);
  });

  it('stop() ends every timer and watcher', async () => {
    const l = make();
    l.start();
    await sleep(100);
    l.stop();
    const before = asks;
    await sleep(300);
    assert.equal(asks, before);
  });
});
