// The pure parts of the hook protocol (plugin/hooks/protocol.ts), every branch, with no process and no socket.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildOutput,
  channelPaths,
  cleanMessage,
  DENIED_WITHOUT_REASON,
  filterHeader,
  isHookEvent,
  PLAN_CHANGES_PREFIX,
  problemWithAnswers,
  questionsOf,
  readPermissionInput,
  stateDirectory,
  type PermissionInput,
} from '../plugin/hooks/protocol.ts';

const SID = '11111111-1111-4111-8111-111111111111';
const input = (toolName: string, toolInput: Record<string, unknown> = {}): PermissionInput => ({ sessionId: SID, toolName, toolInput, cwd: null, agentId: null });
const QUESTIONS = { questions: [{ question: 'Which one?', header: 'Pick', options: [{ label: 'A', description: 'first' }, { label: 'B' }], multiSelect: true }] };

describe('where the state lives', () => {
  it('ATALAYA_STATE_DIR first, then XDG_STATE_HOME, then the home; relative values are ignored', () => {
    assert.equal(stateDirectory({ ATALAYA_STATE_DIR: '/a/b' }, '/h'), '/a/b');
    assert.equal(stateDirectory({ ATALAYA_STATE_DIR: 'relative', XDG_STATE_HOME: '/x' }, '/h'), '/x/atalaya');
    assert.equal(stateDirectory({ XDG_STATE_HOME: 'relative' }, '/h'), '/h/.local/state/atalaya');
    assert.equal(stateDirectory({}, '/h'), '/h/.local/state/atalaya');
  });
  it('the socket and the token file are inside it', () => {
    assert.deepEqual(channelPaths('/s'), { runDir: '/s/run', socket: '/s/run/hooks.sock', headers: '/s/hook-headers' });
  });
});

describe('small checks', () => {
  it('filterHeader keeps a safe alphabet, 200 characters, the first of a list, and nothing for other types', () => {
    assert.equal(filterHeader('ab c\n/d_e:f-g.h"<>'), 'abc/d_e:f-g.h');
    assert.equal(filterHeader('x'.repeat(300)).length, 200);
    assert.equal(filterHeader(['one', 'two']), 'one');
    assert.equal(filterHeader([]), '');
    assert.equal(filterHeader(7), '');
    assert.equal(filterHeader(undefined), '');
  });
  it('isHookEvent knows the four events', () => {
    for (const e of ['session-start', 'user-prompt-submit', 'stop', 'session-end']) assert.ok(isHookEvent(e));
    assert.ok(!isHookEvent('permission'));
    assert.ok(!isHookEvent(4));
  });
  it('cleanMessage drops control and invisible characters and cuts by characters', () => {
    assert.equal(cleanMessage('  a‮b\u0007c​d  ', 50), 'abcd');
    assert.equal(cleanMessage('😀😀😀😀', 2), '😀😀');
  });
});

describe('reading the permission input', () => {
  const ok = { session_id: SID, tool_name: 'Bash', tool_input: { command: 'ls' }, cwd: '/work', agent_id: 'sub-1' };
  it('takes a good one, with cwd and agent when they are there', () => {
    assert.deepEqual(readPermissionInput(ok), { sessionId: SID, toolName: 'Bash', toolInput: { command: 'ls' }, cwd: '/work', agentId: 'sub-1' });
    assert.deepEqual(readPermissionInput({ ...ok, cwd: '', agent_id: 5 }), { sessionId: SID, toolName: 'Bash', toolInput: { command: 'ls' }, cwd: null, agentId: null });
  });
  it('refuses everything else', () => {
    for (const bad of [null, 'x', 7, [], { ...ok, session_id: 'nope' }, { ...ok, session_id: 4 }, { ...ok, tool_name: '' }, { ...ok, tool_name: 'x'.repeat(201) }, { ...ok, tool_name: 3 }, { ...ok, tool_input: null }, { ...ok, tool_input: [] }, { ...ok, tool_input: 'x' }]) {
      assert.equal(readPermissionInput(bad), null, JSON.stringify(bad));
    }
  });
});

describe('questions and answers', () => {
  it('reads questions with their options', () => {
    assert.deepEqual(questionsOf(QUESTIONS), [{ question: 'Which one?', header: 'Pick', multiSelect: true, options: [{ label: 'A', description: 'first' }, { label: 'B', description: null }] }]);
    assert.deepEqual(questionsOf({ questions: [{ question: 'Q' }] }), [{ question: 'Q', header: null, options: [], multiSelect: false }]);
  });
  it('gives null when there are none, too many or one is not a question', () => {
    for (const bad of [{}, { questions: 'x' }, { questions: [] }, { questions: Array.from({ length: 21 }, () => ({ question: 'q' })) }, { questions: [null] }, { questions: ['x'] }, { questions: [{ question: '' }] }, { questions: [{ question: 5 }] }]) {
      assert.equal(questionsOf(bad), null, JSON.stringify(bad));
    }
    assert.deepEqual(questionsOf({ questions: [{ question: 'Q', options: [null, 'x', { label: 7 }, { label: 'ok' }] }] })?.[0]?.options, [{ label: 'ok', description: null }]);
  });
  it('problemWithAnswers names what is wrong, and null when it is fine', () => {
    const qs = [{ question: 'A?' }, { question: 'B?' }];
    assert.equal(problemWithAnswers([], {}), 'there are no questions');
    for (const bad of [null, 'x', []]) assert.equal(problemWithAnswers(qs, bad), 'answers is not an object');
    assert.equal(problemWithAnswers(qs, Object.create({ 'A?': 'x' }) as object), 'answers is not a plain object');
    assert.equal(problemWithAnswers([{ question: 'A?' }, { question: 'A?' }], { 'A?': 'x' }), 'two questions have the same text');
    assert.equal(problemWithAnswers(qs, { 'A?': 'x' }), 'a question is missing its answer');
    assert.equal(problemWithAnswers(qs, { 'A?': 'x', 'B?': 'y', 'C?': 'z' }), 'there are extra answers');
    assert.equal(problemWithAnswers(qs, { 'A?': 'x', 'C?': 'y' }), 'an answer matches no question');
    assert.equal(problemWithAnswers(qs, { 'A?': 'x', 'B?': 3 }), 'an answer is not text');
    assert.equal(problemWithAnswers(qs, { 'A?': 'x', 'B?': '  ' }), 'an answer is empty or too long');
    assert.equal(problemWithAnswers(qs, { 'A?': 'x', 'B?': 'y'.repeat(2001) }), 'an answer is empty or too long');
    assert.equal(problemWithAnswers(qs, { 'A?': 'x', 'B?': 'y' }), null);
    assert.equal(problemWithAnswers(qs, Object.assign(Object.create(null) as object, { 'A?': 'x', 'B?': 'y' })), null);
  });
});

describe('what the hook prints', () => {
  const env = (value: unknown): string => JSON.stringify(value);
  const decision = (built: ReturnType<typeof buildOutput>): Record<string, unknown> => {
    assert.ok(built.ok);
    return (JSON.parse(built.output) as { hookSpecificOutput: { decision: Record<string, unknown> } }).hookSpecificOutput.decision;
  };
  it('allow: a bare allow, except for the tools that need an input', () => {
    assert.deepEqual(decision(buildOutput(input('Bash'), env({ v: 1, decision: 'allow' }))), { behavior: 'allow' });
    for (const tool of ['AskUserQuestion', 'ExitPlanMode']) assert.deepEqual(buildOutput(input(tool), env({ v: 1, decision: 'allow' })), { ok: false, reason: 'allow-needs-input' });
  });
  it('deny: with the message cleaned, or the default one; never interrupts', () => {
    assert.deepEqual(decision(buildOutput(input('Bash'), env({ v: 1, decision: 'deny', message: ' no‮ thanks ' }))), { behavior: 'deny', message: 'no thanks', interrupt: false });
    assert.deepEqual(decision(buildOutput(input('Bash'), env({ v: 1, decision: 'deny' }))), { behavior: 'deny', message: DENIED_WITHOUT_REASON, interrupt: false });
    assert.equal(decision(buildOutput(input('Bash'), env({ v: 1, decision: 'deny', message: 5 }))).message, DENIED_WITHOUT_REASON);
  });
  it('answer: only for a question, with answers that match', () => {
    const answers = { 'Which one?': 'A, B' };
    const built = decision(buildOutput(input('AskUserQuestion', QUESTIONS), env({ v: 1, decision: 'answer', answers })));
    assert.deepEqual(built, { behavior: 'allow', updatedInput: { ...QUESTIONS, answers } });
    assert.deepEqual(buildOutput(input('Bash'), env({ v: 1, decision: 'answer', answers })), { ok: false, reason: 'answer-without-question' });
    assert.deepEqual(buildOutput(input('AskUserQuestion', {}), env({ v: 1, decision: 'answer', answers })), { ok: false, reason: 'unreadable-questions' });
    assert.deepEqual(buildOutput(input('AskUserQuestion', QUESTIONS), env({ v: 1, decision: 'answer', answers: {} })), { ok: false, reason: 'answers: a question is missing its answer' });
  });
  it('plans: approve keeps the input; changes need text and a plan', () => {
    const plan = { plan: 'do it' };
    assert.deepEqual(decision(buildOutput(input('ExitPlanMode', plan), env({ v: 1, decision: 'approve_plan' }))), { behavior: 'allow', updatedInput: plan });
    assert.deepEqual(buildOutput(input('Bash'), env({ v: 1, decision: 'approve_plan' })), { ok: false, reason: 'approve-without-plan' });
    assert.deepEqual(decision(buildOutput(input('ExitPlanMode', plan), env({ v: 1, decision: 'change_plan', message: 'shorter' }))), { behavior: 'deny', message: `${PLAN_CHANGES_PREFIX}shorter`, interrupt: false });
    assert.deepEqual(buildOutput(input('ExitPlanMode', plan), env({ v: 1, decision: 'change_plan', message: ' ' })), { ok: false, reason: 'change-plan-empty' });
    assert.deepEqual(buildOutput(input('Bash'), env({ v: 1, decision: 'change_plan', message: 'x' })), { ok: false, reason: 'change-without-plan' });
  });
  it('anything odd is no decision', () => {
    assert.deepEqual(buildOutput(input('Bash'), 'not json'), { ok: false, reason: 'unreadable-envelope' });
    for (const text of ['null', '[]', '"x"', '7']) assert.deepEqual(buildOutput(input('Bash'), text), { ok: false, reason: 'unreadable-envelope' });
    assert.deepEqual(buildOutput(input('Bash'), env({ v: 2, decision: 'allow' })), { ok: false, reason: 'envelope-version' });
    assert.deepEqual(buildOutput(input('Bash'), env({ v: 1, decision: 'always-allow' })), { ok: false, reason: 'unknown-decision' });
  });
});
