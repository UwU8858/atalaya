// The tracker with real files and real inotify, using invented transcripts in a temporary folder.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { FlowTracker, projectFolderName } from '../src/flows/tracker.ts';
import type { FlowNode } from '../src/shared/flow.ts';
import * as t from './helpers/transcripts.ts';

let root = '';
let tracker: FlowTracker | null = null;
const flows = new Map<string, FlowNode[]>();
const stamps: { at: number; nodes: FlowNode[] }[] = [];
let sessionNotices = 0;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'atalaya-test-tracker-'));
  flows.clear();
  stamps.length = 0;
  sessionNotices = 0;
});
afterEach(() => {
  tracker?.close();
  tracker = null;
  rmSync(root, { recursive: true, force: true });
});

function start(claudeDir: string): FlowTracker {
  tracker = new FlowTracker({
    claudeDir,
    onFlow: (sid, nodes) => {
      flows.set(sid, [...nodes]);
      stamps.push({ at: performance.now(), nodes: [...nodes] });
    },
    onSession: () => {
      sessionNotices++;
    },
    // Short waits so the tests are quick; the defaults (100 / 400 ms) are checked by the latency test.
    waitMs: 100,
    maxMs: 400,
    // Linux: inotify is the way and the rescan is a rare net. macOS: new folders may go unnoticed, so the net is quick.
    rescanMs: process.platform === 'darwin' ? 500 : 60_000,
  });
  return tracker;
}

async function waitFor(check: () => boolean, ms = 4_000): Promise<number> {
  const begin = performance.now();
  while (!check()) {
    if (performance.now() - begin > ms) assert.fail(`waited ${String(ms)} ms for a condition that did not come true; last tree: ${JSON.stringify(flows.get(t.SID)?.map((n) => [n.id, n.state]))}`);
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  return performance.now() - begin;
}

const states = (): Record<string, string> => Object.fromEntries((flows.get(t.SID) ?? []).map((n) => [n.id, n.state]));
const ids = (kind: string): string[] => (flows.get(t.SID) ?? []).filter((n) => n.kind === kind).map((n) => n.id).sort();

describe('projectFolderName', () => {
  it('turns every character that is not a letter or digit into a dash', () => {
    assert.equal(projectFolderName('/work/demo'), '-work-demo');
    assert.equal(projectFolderName('/tmp/a b.c_d'), '-tmp-a-b-c-d');
  });
});

describe('FlowTracker: three subagents', () => {
  it('shows three subagents within 2 s of their files appearing, and ends each in the right state', async () => {
    const claude = t.fakeClaude(root);
    claude.write(`${t.SID}.jsonl`, t.userPrompt(t.T0, 'start') + t.hugeBlob(100));
    const tr = start(claude.claudeDir);
    tr.track([{ sid: t.SID, cwd: '/work/demo' }]);
    tr.setTerminal(t.SID, 'demo', 'working');
    assert.deepEqual(flows.get(t.SID) ?? [], [], 'only the main session: nothing to draw');

    // The session folder does not exist yet: it appears with the three subagents (the "new folder" path).
    const begin = performance.now();
    for (const [n, agent] of [[1, 'a1111'], [2, 'a2222'], [3, 'a3333']] as const) {
      claude.write(`${t.SID}/subagents/agent-${agent}.meta.json`, t.agentMeta(`Task ${String(n)}`, { toolUseId: `toolu_${String(n)}` }));
      claude.write(`${t.SID}/subagents/agent-${agent}.jsonl`, t.hugeBlob(120) + t.assistantText(Date.now(), `working on ${String(n)}`));
    }
    claude.append(`${t.SID}.jsonl`, [1, 2, 3].map((n) => t.agentLaunch(Date.now(), `toolu_${String(n)}`, `Task ${String(n)}`)).join(''));
    const seen = await waitFor(() => ids('subagent').length === 3);
    const elapsed = performance.now() - begin;
    assert.ok(elapsed < 2_000, `the tree took ${String(Math.round(elapsed))} ms`);
    assert.ok(seen < 2_000);
    assert.deepEqual(states(), { session: 'working', a1111: 'working', a2222: 'working', a3333: 'working' });
    assert.match((flows.get(t.SID) ?? []).find((n) => n.id === 'a2222')?.lastLine ?? '', /working on 2/);

    // They finish: one by its meta flag, one by a notification, one by a failed notification.
    claude.write(`${t.SID}/subagents/agent-a1111.meta.json`, t.agentMeta('Task 1', { toolUseId: 'toolu_1', finished: true }));
    claude.append(`${t.SID}.jsonl`, t.agentLaunched(Date.now(), 'toolu_2', 'a2222') + t.taskNotification(Date.now(), 'a2222', 'toolu_2', 'completed') + t.taskNotification(Date.now(), 'a3333', 'toolu_3', 'failed'));
    await waitFor(() => states().a1111 === 'done' && states().a2222 === 'done' && states().a3333 === 'failed');
    assert.deepEqual(states(), { session: 'working', a1111: 'done', a2222: 'done', a3333: 'failed' });
    assert.ok(sessionNotices > 0, 'the terminal list is told when its last line or live work changes');
    assert.equal(tr.hasLiveWork(t.SID), false);
  });

  it('knows a subagent that was already running when the terminal was first seen', () => {
    const claude = t.fakeClaude(root);
    claude.write(`${t.SID}.jsonl`, t.userPrompt(t.T0, 'start') + t.agentLaunch(Date.now(), 'toolu_1', 'Old task') + t.agentLaunched(Date.now(), 'toolu_1', 'a1111'));
    claude.write(`${t.SID}/subagents/agent-a1111.meta.json`, t.agentMeta('Old task', { toolUseId: 'toolu_1' }));
    claude.write(`${t.SID}/subagents/agent-a1111.jsonl`, t.assistantText(Date.now(), 'still going'));
    const tr = start(claude.claudeDir);
    tr.track([{ sid: t.SID, cwd: '/work/demo' }]);
    assert.deepEqual(states(), { session: 'unknown', a1111: 'working' });
    assert.equal(tr.hasLiveWork(t.SID), true);
    assert.deepEqual(Object.keys(tr.snapshot()), [t.SID]);
  });
});

describe('FlowTracker: a workflow with three agents', () => {
  it('shows the run and its agents as they start, and ends each one in its state', async () => {
    const claude = t.fakeClaude(root);
    claude.write(`${t.SID}.jsonl`, t.userPrompt(t.T0, 'run it'));
    const tr = start(claude.claudeDir);
    tr.track([{ sid: t.SID, cwd: '/work/demo' }]);
    tr.setTerminal(t.SID, 'demo', 'working');
    const run = 'wf_demo-001';
    const runDir = `${t.SID}/subagents/workflows/${run}`;

    const begin = performance.now();
    claude.append(`${t.SID}.jsonl`, t.workflowLaunch(Date.now(), 'toolu_w') + t.workflowLaunched(Date.now(), 'toolu_w', run, 'task1', 'demo-flow'));
    claude.write(`${runDir}/journal.jsonl`, t.journal({ type: 'launched' }, ...['w1', 'w2', 'w3'].map((a, i) => ({ type: 'started', agentId: a, label: `say-${String(i + 1)}`, phase: 'Say' }))));
    for (const a of ['w1', 'w2', 'w3']) claude.write(`${runDir}/agent-${a}.meta.json`, t.agentMeta(`say-${a}`, { workflowPhase: 'Say', inWorkflowRun: true }));
    await waitFor(() => ids('workflow').length === 1 && ids('workflow_agent').length === 3);
    const elapsed = performance.now() - begin;
    assert.ok(elapsed < 2_000, `the workflow took ${String(Math.round(elapsed))} ms to appear`);
    assert.deepEqual(states(), { session: 'working', [run]: 'working', w1: 'working', w2: 'working', w3: 'working' });
    const nodes = flows.get(t.SID) ?? [];
    assert.deepEqual(nodes.filter((n) => n.kind === 'workflow_agent').map((n) => n.parentId), [run, run, run]);

    claude.append(`${runDir}/journal.jsonl`, t.journal({ type: 'result', agentId: 'w1', result: 'one' }, { type: 'result', agentId: 'w2', result: 'two' }, { type: 'result', agentId: 'w3', result: 'three' }));
    await waitFor(() => ['w1', 'w2', 'w3'].every((a) => states()[a] === 'done'));
    assert.equal(states()[run], 'working', 'the run goes on until Claude Code says it ended');

    claude.write(`${t.SID}/workflows/${run}.json`, t.runSummary(run, 'completed', ['w1', 'w2', 'w3'].map((agentId) => ({ agentId, label: agentId, state: 'done', startedAt: t.T0, durationMs: 900 })), t.T0));
    claude.append(`${t.SID}.jsonl`, t.taskNotification(Date.now(), 'task1', 'toolu_w', 'completed'));
    await waitFor(() => states()[run] === 'done');
    assert.deepEqual(states(), { session: 'working', [run]: 'done', w1: 'done', w2: 'done', w3: 'done' });
  });
});

describe('FlowTracker: care', () => {
  it('does not read other sessions that share the project folder, and forgets terminals that are gone', async () => {
    const claude = t.fakeClaude(root);
    claude.write(`${t.SID}.jsonl`, t.userPrompt(t.T0, 'mine'));
    claude.write(`${t.SID_B}.jsonl`, t.userPrompt(t.T0, 'not mine'));
    const tr = start(claude.claudeDir);
    tr.track([{ sid: t.SID, cwd: '/work/demo' }]);
    const before = stamps.length;
    claude.append(`${t.SID_B}.jsonl`, t.agentLaunch(Date.now(), 'toolu_x', 'Other') + t.agentLaunched(Date.now(), 'toolu_x', 'b9999'));
    claude.write(`${t.SID_B}/subagents/agent-b9999.meta.json`, t.agentMeta('Other'));
    await new Promise((resolve) => setTimeout(resolve, 700));
    assert.equal(stamps.length, before);
    assert.deepEqual(tr.snapshot(), {});

    claude.write(`${t.SID}/subagents/agent-a1111.meta.json`, t.agentMeta('Mine'));
    await waitFor(() => ids('subagent').length === 1);
    tr.track([]);
    assert.deepEqual(flows.get(t.SID), [], 'an empty tree is sent when the terminal goes away');
    assert.deepEqual(tr.snapshot(), {});
  });

  it('survives garbage: broken json, a truncated line, a folder named like an agent', () => {
    const claude = t.fakeClaude(root);
    claude.write(`${t.SID}.jsonl`, 'not json\n{"type":"assistant","mess');
    claude.write(`${t.SID}/subagents/agent-a1111.meta.json`, '{broken');
    claude.write(`${t.SID}/subagents/agent-a2222.jsonl`, '\u0000\u0000garbage\n');
    mkdirSync(path.join(claude.sessionDir, 'subagents', 'agent-a3333.jsonl'), { recursive: true });
    writeFileSync(path.join(claude.sessionDir, 'subagents', 'agent-..%2f.meta.json'), '{}');
    const tr = start(claude.claudeDir);
    assert.doesNotThrow(() => {
      tr.track([{ sid: t.SID, cwd: '/work/demo' }]);
    });
    assert.ok(Array.isArray(tr.snapshot()[t.SID] ?? []));
  });

  it('a session with no transcript yet is picked up when the file appears (on the next look)', async () => {
    const claude = t.fakeClaude(root);
    const tr = start(claude.claudeDir);
    tr.track([{ sid: t.SID, cwd: '/work/demo' }]);
    assert.deepEqual(tr.snapshot(), {});
    claude.write(`${t.SID}.jsonl`, t.userPrompt(t.T0, 'hi') + t.assistantText(Date.now(), 'hello there'));
    claude.write(`${t.SID}/subagents/agent-a1111.meta.json`, t.agentMeta('Late'));
    tr.track([{ sid: t.SID, cwd: '/work/demo' }]);
    await waitFor(() => ids('subagent').length === 1);
    assert.equal(tr.terminalLine(t.SID), 'hello there');
  });

  it('a terminal seen before its transcript exists shows its subagents without another look (a burst of new terminals)', async () => {
    const claude = t.fakeClaude(root);
    const tr = start(claude.claudeDir);
    tr.track([{ sid: t.SID, cwd: '/work/demo' }]); // the one and only look: the file does not exist yet
    await new Promise((resolve) => setTimeout(resolve, 200));
    claude.write(`${t.SID}.jsonl`, t.userPrompt(t.T0, 'hi') + t.assistantText(Date.now(), 'hello there'));
    claude.write(`${t.SID}/subagents/agent-a1111.meta.json`, t.agentMeta('Late'));
    const took = await waitFor(() => ids('subagent').length === 1, 2_000);
    assert.ok(took < 2_000, `took ${String(Math.round(took))} ms`);
  });
});
