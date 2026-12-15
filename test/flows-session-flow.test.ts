import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseAgentMeta, parseJournalLine, parseRunSummary, parseTranscriptLine, type JournalEvent } from '../src/flows/parse.ts';
import { SessionFlow, STALE_MS, type FlowContext } from '../src/flows/session-flow.ts';
import type { FlowNode, NodeState } from '../src/shared/flow.ts';
import type { TerminalState } from '../src/shared/state.ts';
import * as t from './helpers/transcripts.ts';

const rows = (...text: string[]) => text.flatMap((chunk) => chunk.split('\n').filter(Boolean)).flatMap((l) => parseTranscriptLine(l));
const ctx = (now: number, terminalState: TerminalState = 'working'): FlowContext => ({ now, terminalName: 'demo', terminalState });
const stateOf = (nodes: readonly FlowNode[], id: string): NodeState | undefined => nodes.find((n) => n.id === id)?.state;
const meta = (text: string) => {
  const parsed = parseAgentMeta(text);
  assert.ok(parsed);
  return parsed;
};

describe('SessionFlow: background subagents', () => {
  it('draws three subagents as they launch, and each ends in the state its notification says', () => {
    const flow = new SessionFlow();
    assert.deepEqual(flow.nodes(ctx(t.T0)), [], 'nothing to draw yet');
    flow.applyMain(rows(
      t.agentLaunch(t.T0, 'toolu_1', 'Read the docs'),
      t.agentLaunch(t.T0 + 1, 'toolu_2', 'Run the tests'),
      t.agentLaunch(t.T0 + 2, 'toolu_3', 'Check the links'),
      t.agentLaunched(t.T0 + 10, 'toolu_1', 'a1'),
      t.agentLaunched(t.T0 + 11, 'toolu_2', 'a2'),
      t.agentLaunched(t.T0 + 12, 'toolu_3', 'a3'),
    ));
    let nodes = flow.nodes(ctx(t.T0 + 20));
    assert.deepEqual(nodes.map((n) => [n.id, n.kind, n.state, n.parentId]), [
      ['session', 'session', 'working', null],
      ['a1', 'subagent', 'working', 'session'],
      ['a2', 'subagent', 'working', 'session'],
      ['a3', 'subagent', 'working', 'session'],
    ]);
    assert.equal(nodes.find((n) => n.id === 'a1')?.label, 'Read the docs');
    assert.equal(nodes.find((n) => n.id === 'a1')?.model, 'haiku');
    assert.equal(flow.hasLiveWork(ctx(t.T0 + 20, 'ready')), true, 'a running subagent is work even if the main turn ended');

    flow.applyMain(rows(
      t.taskNotification(t.T0 + 5_000, 'a1', 'toolu_1', 'completed'),
      t.taskNotification(t.T0 + 6_000, 'a2', 'toolu_2', 'failed'),
      t.taskNotification(t.T0 + 7_000, 'a3', 'toolu_3', 'killed'),
    ));
    nodes = flow.nodes(ctx(t.T0 + 8_000));
    assert.deepEqual([stateOf(nodes, 'a1'), stateOf(nodes, 'a2'), stateOf(nodes, 'a3')], ['done', 'failed', 'stopped']);
    assert.equal(nodes.find((n) => n.id === 'a1')?.endedMs, t.T0 + 5_000);
    assert.equal(flow.hasLiveWork(ctx(t.T0 + 8_000, 'ready')), false);
  });

  it('a subagent stopped with TaskStop ends as stopped, although Claude Code sends no notification for it', () => {
    const flow = new SessionFlow();
    flow.applyMain(rows(t.agentLaunch(t.T0, 'toolu_1', 'Long job'), t.agentLaunched(t.T0 + 5, 'toolu_1', 'a1'), t.taskStop(t.T0 + 100, 'toolu_s', 'a1')));
    assert.equal(stateOf(flow.nodes(ctx(t.T0 + 120)), 'a1'), 'working', 'not stopped until the tool answers');
    flow.applyMain(rows(t.toolResult(t.T0 + 150, 'toolu_s')));
    const node = flow.nodes(ctx(t.T0 + 200)).find((n) => n.id === 'a1');
    assert.ok(node);
    assert.equal(node.state, 'stopped');
    assert.equal(node.endedMs, t.T0 + 150);
  });

  it('uses the `finished` flag of the meta file when the notification is out of reach', () => {
    const flow = new SessionFlow();
    flow.applyAgentMeta('a1', null, meta(t.agentMeta('Run the tests')), { birthMs: t.T0, mtimeMs: t.T0 });
    assert.equal(stateOf(flow.nodes(ctx(t.T0 + 1_000)), 'a1'), 'working');
    flow.applyAgentMeta('a1', null, meta(t.agentMeta('Run the tests', { finished: true })), { birthMs: t.T0, mtimeMs: t.T0 + 4_000 });
    const node = flow.nodes(ctx(t.T0 + 5_000)).find((n) => n.id === 'a1');
    assert.ok(node);
    assert.equal(node.state, 'done');
    assert.equal(node.endedMs, t.T0 + 4_000);
    assert.equal(node.startedMs, t.T0);
  });

  it('a notification that arrives before its launch is kept and applied when the launch is seen', () => {
    const flow = new SessionFlow();
    flow.applyMain(rows(t.taskNotification(t.T0 + 9, 'a9', 'toolu_9', 'completed')));
    flow.applyAgentMeta('a9', null, meta(t.agentMeta('Late')), { birthMs: t.T0, mtimeMs: t.T0 });
    assert.equal(stateOf(flow.nodes(ctx(t.T0 + 20)), 'a9'), 'done');
  });

  it('a foreground subagent that answers at once is done, or failed when the tool says error', () => {
    const flow = new SessionFlow();
    flow.applyMain(rows(t.agentLaunch(t.T0, 'toolu_1', 'Quick'), t.agentSyncResult(t.T0 + 500, 'toolu_1', 'a1'), t.agentLaunch(t.T0 + 1, 'toolu_2', 'Broken'), t.agentSyncResult(t.T0 + 600, 'toolu_2', 'a2', true)));
    const nodes = flow.nodes(ctx(t.T0 + 1_000));
    assert.deepEqual([stateOf(nodes, 'a1'), stateOf(nodes, 'a2')], ['done', 'failed']);
  });

  it('a node with no news for ten minutes is "unknown", not "working" forever', () => {
    const flow = new SessionFlow();
    flow.applyAgentMeta('a1', null, meta(t.agentMeta('Lost')), { birthMs: t.T0, mtimeMs: t.T0 });
    assert.equal(stateOf(flow.nodes(ctx(t.T0 + STALE_MS - 1)), 'a1'), 'working');
    assert.equal(stateOf(flow.nodes(ctx(t.T0 + STALE_MS + 1)), 'a1'), 'unknown');
    assert.equal(flow.hasLiveWork(ctx(t.T0 + STALE_MS + 1, 'ready')), false);
  });

  it('a subagent waiting on a tool while the terminal asks permission is "needs_permission"', () => {
    const flow = new SessionFlow();
    flow.applyAgentMeta('a1', null, meta(t.agentMeta('Writer')), { birthMs: t.T0, mtimeMs: t.T0 });
    flow.applyAgentRows('a1', null, rows(t.assistantToolUse(t.T0 + 10, 'toolu_w', 'Write', { file_path: '/work/x' })), t.T0 + 10);
    assert.equal(stateOf(flow.nodes(ctx(t.T0 + 1_000, 'working')), 'a1'), 'working');
    const asking = flow.nodes(ctx(t.T0 + 1_000, 'needs_permission'));
    assert.equal(stateOf(asking, 'a1'), 'needs_permission');
    assert.match(flow.terminalLine('needs_permission', t.T0 + 1_000) ?? '', /subagent waits for permission: Writer/);
    flow.applyAgentRows('a1', null, rows(t.toolResult(t.T0 + 2_000, 'toolu_w')), t.T0 + 2_000);
    assert.equal(stateOf(flow.nodes(ctx(t.T0 + 3_000, 'needs_permission')), 'a1'), 'working');
  });

  it('keeps the last thing a subagent said, one line, with secrets hidden', () => {
    const flow = new SessionFlow();
    flow.applyAgentMeta('a1', null, meta(t.agentMeta('Talker')), { birthMs: t.T0, mtimeMs: t.T0 });
    flow.applyAgentRows('a1', null, rows(t.assistantText(t.T0 + 5, 'Found 3 files\nand password=hunter2hunter2 too')), t.T0 + 5);
    const line = flow.nodes(ctx(t.T0 + 10)).find((n) => n.id === 'a1')?.lastLine ?? '';
    assert.match(line, /^Found 3 files and password=\[hidden\] too$/);
  });
});

describe('SessionFlow: workflows', () => {
  const RUN = 'wf_demo-001';
  const start = (flow: SessionFlow): void => {
    flow.applyMain(rows(t.workflowLaunch(t.T0, 'toolu_w'), t.workflowLaunched(t.T0 + 5, 'toolu_w', RUN, 'task1', 'demo-flow')));
    const journal: JournalEvent[] = ['{"type":"launched"}', ...[1, 2, 3].map((n) => `{"type":"started","agentId":"w${String(n)}","label":"say-${String(n)}","phase":"Say"}`)].map((l) => parseJournalLine(l)).filter((e): e is JournalEvent => e !== null);
    flow.applyJournal(RUN, journal, t.T0 + 100);
  };

  it('shows the workflow with its three agents under it, working', () => {
    const flow = new SessionFlow();
    start(flow);
    const nodes = flow.nodes(ctx(t.T0 + 200));
    assert.deepEqual(nodes.map((n) => [n.id, n.kind, n.parentId, n.state]), [
      ['session', 'session', null, 'working'],
      [RUN, 'workflow', 'session', 'working'],
      ['w1', 'workflow_agent', RUN, 'working'],
      ['w2', 'workflow_agent', RUN, 'working'],
      ['w3', 'workflow_agent', RUN, 'working'],
    ]);
    assert.equal(nodes.find((n) => n.id === RUN)?.label, 'demo-flow');
  });

  it('each agent ends when the journal says so, and the run ends with its notification', () => {
    const flow = new SessionFlow();
    start(flow);
    flow.applyJournal(RUN, [{ type: 'result', agentId: 'w1', text: 'one' }, { type: 'failed', agentId: 'w2', text: 'boom' }], t.T0 + 1_000);
    let nodes = flow.nodes(ctx(t.T0 + 1_100));
    assert.deepEqual([stateOf(nodes, 'w1'), stateOf(nodes, 'w2'), stateOf(nodes, 'w3'), stateOf(nodes, RUN)], ['done', 'failed', 'working', 'working']);
    flow.applyJournal(RUN, [{ type: 'result', agentId: 'w3', text: 'three' }], t.T0 + 1_500);
    flow.applyMain(rows(t.taskNotification(t.T0 + 1_600, 'task1', 'toolu_w', 'completed', 'Dynamic workflow finished')));
    nodes = flow.nodes(ctx(t.T0 + 2_000, 'ready'));
    assert.deepEqual([stateOf(nodes, 'w1'), stateOf(nodes, 'w2'), stateOf(nodes, 'w3'), stateOf(nodes, RUN)], ['done', 'failed', 'done', 'done']);
    assert.equal(flow.hasLiveWork(ctx(t.T0 + 2_000, 'ready')), false);
  });

  it('the run summary gives the exact states and times, and closes agents it does not mention', () => {
    const flow = new SessionFlow();
    start(flow);
    const summary = parseRunSummary(t.runSummary(RUN, 'completed', [{ agentId: 'w1', label: 'say-1', state: 'done', startedAt: t.T0 + 100, durationMs: 900 }, { agentId: 'w2', label: 'say-2', state: 'done', startedAt: t.T0 + 100, durationMs: 950 }], t.T0));
    assert.ok(summary);
    flow.applyRunSummary(summary);
    const nodes = flow.nodes(ctx(t.T0 + 5_000, 'ready'));
    assert.deepEqual([stateOf(nodes, RUN), stateOf(nodes, 'w1'), stateOf(nodes, 'w2'), stateOf(nodes, 'w3')], ['done', 'done', 'done', 'done']);
    assert.equal(nodes.find((n) => n.id === 'w1')?.endedMs, t.T0 + 1_000);
    assert.equal(nodes.find((n) => n.id === RUN)?.endedMs, t.T0 + 3_000);
  });

  it('a cancelled run closes its agents as stopped', () => {
    const flow = new SessionFlow();
    start(flow);
    flow.applyMain(rows(t.taskNotification(t.T0 + 900, 'task1', 'toolu_w', 'killed')));
    const nodes = flow.nodes(ctx(t.T0 + 1_000));
    assert.deepEqual([stateOf(nodes, RUN), stateOf(nodes, 'w1')], ['stopped', 'stopped']);
  });
});

describe('SessionFlow: the line shown in the terminal list', () => {
  it('shows the question when the terminal asks, the tool when it waits for permission, else the last text', () => {
    const flow = new SessionFlow();
    flow.applyMain(rows(t.assistantText(t.T0, 'Working on it')));
    assert.equal(flow.terminalLine('working', t.T0), 'Working on it');
    flow.applyMain(rows(t.assistantToolUse(t.T0 + 1, 'toolu_a', 'AskUserQuestion', { questions: [{ question: 'Use Postgres?' }] })));
    assert.equal(flow.terminalLine('asking', t.T0 + 2), 'Use Postgres?');
    flow.applyMain(rows(t.toolResult(t.T0 + 3, 'toolu_a'), t.assistantToolUse(t.T0 + 4, 'toolu_b', 'Write', { file_path: '/work/x' })));
    assert.equal(flow.terminalLine('needs_permission', t.T0 + 5), 'Waiting for permission to use Write');
    flow.applyMain(rows(t.toolResult(t.T0 + 6, 'toolu_b')));
    assert.equal(flow.terminalLine('ready', t.T0 + 7), 'Working on it');
  });
});
