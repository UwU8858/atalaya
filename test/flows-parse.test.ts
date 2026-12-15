import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { finalState, parseAgentMeta, parseJournalLine, parseRunSummary, parseTranscriptLine } from '../src/flows/parse.ts';
import * as t from './helpers/transcripts.ts';

const parse = (row: string, lite = false) => parseTranscriptLine(row.trimEnd(), { lite });

describe('parseTranscriptLine', () => {
  it('reads an Agent launch, its async result and its task notification', () => {
    assert.deepEqual(parse(t.agentLaunch(t.T0, 'toolu_01', 'Check the docs')), [
      { type: 'tool_use', id: 'toolu_01', name: 'Agent', question: null, ts: t.T0 },
      { type: 'launch', toolUseId: 'toolu_01', kind: 'agent', label: 'Check the docs', model: 'haiku', ts: t.T0 },
    ]);
    const [launched] = parse(t.agentLaunched(t.T0 + 1, 'toolu_01', 'a1111'));
    assert.equal(launched?.type, 'tool_result');
    assert.deepEqual(launched?.type === 'tool_result' ? launched.result : null, { status: 'async_launched', agentId: 'a1111', runId: null, taskId: null, workflowName: null, taskType: null });
    assert.deepEqual(parse(t.taskNotification(t.T0 + 9, 'a1111', 'toolu_01', 'completed', 'Agent "x" finished')), [
      { type: 'notification', taskId: 'a1111', toolUseId: 'toolu_01', status: 'completed', summary: 'Agent "x" finished', ts: t.T0 + 9 },
    ]);
  });

  it('reads a workflow launch and its result (run id, task id and name)', () => {
    const events = parse(t.workflowLaunched(t.T0, 'toolu_02', 'wf_abc-1', 'task9', 'demo-flow'));
    const first = events[0];
    assert.equal(first?.type === 'tool_result' ? first.result?.taskType : null, 'local_workflow');
    assert.equal(first?.type === 'tool_result' ? first.result?.runId : null, 'wf_abc-1');
    assert.equal(first?.type === 'tool_result' ? first.result?.workflowName : null, 'demo-flow');
  });

  it('keeps the question of AskUserQuestion and sanitizes what it shows', () => {
    const row = t.assistantToolUse(t.T0, 'toolu_q', 'AskUserQuestion', { questions: [{ question: 'Which   database?' }] });
    assert.equal((parse(row)[0] as { question: string }).question, 'Which database?');
    const secret = parse(t.assistantText(t.T0, 'password=hunter2hunter2 is here‮', true));
    const text = secret.find((e) => e.type === 'text');
    assert.ok(text?.type === 'text' && !text.text.includes('hunter2hunter2') && !text.text.includes('‮'));
    assert.ok(secret.some((e) => e.type === 'turn_end'));
  });

  it('in lite mode (a subagent transcript) it does not parse results but still sees which tool answered', () => {
    const events = parse(t.toolResult(t.T0, 'toolu_zz'), true);
    assert.deepEqual(events, [{ type: 'tool_result', toolUseId: 'toolu_zz', ts: t.T0, isError: false, result: null }]);
    assert.deepEqual(parse(t.agentLaunch(t.T0, 'toolu_03', 'nested'), true).map((e) => e.type), ['tool_use']);
  });

  it('ignores huge and unknown rows without parsing them, and never throws on garbage', () => {
    assert.deepEqual(parse(t.hugeBlob(300)), []);
    for (const junk of ['', '{', 'null', '[]', '{"type":"assistant"', '{"type":"user","message":5}', '{"type":"assistant","message":{"content":"x"}}']) {
      assert.doesNotThrow(() => parseTranscriptLine(junk));
    }
  });

  it('rejects ids that could climb out of a folder', () => {
    const events = parse(t.agentLaunched(t.T0, 'toolu_01', '../../etc'));
    const first = events[0];
    assert.equal(first?.type === 'tool_result' ? first.result : 'x', null);
    assert.deepEqual(parse(t.taskNotification(t.T0, '../x', 'toolu', 'completed')), []);
  });
});

describe('meta, journal and run summary', () => {
  it('reads the meta file of a subagent (finished or not)', () => {
    assert.equal(parseAgentMeta(t.agentMeta('Read files'))?.finished, false);
    assert.equal(parseAgentMeta(t.agentMeta('Read files', { finished: true }))?.finished, true);
    assert.equal(parseAgentMeta(t.agentMeta('x', { workflowPhase: 'Say' }))?.phase, 'Say');
    assert.equal(parseAgentMeta('not json'), null);
    assert.equal(parseAgentMeta('[]'), null);
  });

  it('reads the journal of a workflow run, and treats anything that says error as a failure', () => {
    assert.deepEqual(parseJournalLine('{"type":"launched"}'), { type: 'launched' });
    assert.deepEqual(parseJournalLine('{"type":"started","agentId":"a1","label":"say-1","phase":"Say"}'), { type: 'started', agentId: 'a1', label: 'say-1', phase: 'Say' });
    assert.deepEqual(parseJournalLine('{"type":"result","agentId":"a1","result":"ok"}'), { type: 'result', agentId: 'a1', text: 'ok' });
    assert.deepEqual(parseJournalLine('{"type":"agent_error","agentId":"a2","error":"boom"}'), { type: 'failed', agentId: 'a2', text: 'boom' });
    assert.equal(parseJournalLine('{"type":"something_new"}'), null);
    assert.equal(parseJournalLine('{"type":"started","agentId":"../x"}'), null);
    assert.equal(parseJournalLine('garbage'), null);
  });

  it('reads the summary of a finished run with the exact time of each agent', () => {
    const summary = parseRunSummary(t.runSummary('wf_x', 'completed', [{ agentId: 'a1', label: 'say-1', state: 'done', startedAt: t.T0 + 100, durationMs: 900 }], t.T0));
    assert.equal(summary?.state, 'done');
    assert.equal(summary?.endedMs, t.T0 + 3000);
    assert.deepEqual(summary?.agents.map((a) => [a.agentId, a.state, a.durationMs]), [['a1', 'done', 900]]);
    assert.equal(parseRunSummary('{"status":"completed"}'), null);
  });

  it('maps status words to final states and leaves unknown words alone', () => {
    assert.equal(finalState('completed'), 'done');
    assert.equal(finalState('failed'), 'failed');
    assert.equal(finalState('killed'), 'stopped');
    assert.equal(finalState('cancelled'), 'stopped');
    assert.equal(finalState('running'), null);
    assert.equal(finalState(null), null);
  });
});
