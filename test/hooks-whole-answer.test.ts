// What a person writes or picks on the page reaches the terminal whole, and the page offers only what the terminal can
// take: the longest reason is not cut on the way, typed answers lose the characters nobody can see, and a question that
// cannot be read (or told apart) is never shown with a button that would do nothing.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { ANSWER_MAX_CHARS, MESSAGE_MAX_CHARS, PLAN_CHANGES_PREFIX } from '../plugin/hooks/protocol.ts';
import { classifyRequest } from '../src/hooks/classify.ts';
import { answersFromPicks } from '../src/hooks/service.ts';
import { ANSWER_TEXT_MAX, OPTIONS_SHOWN } from '../src/shared/waits.ts';
import { answer, hookServer, openWaitId, permissionStdin, runHook, SID, type HookServer } from './helpers/hooks.ts';

const classify = (toolName: string, toolInput: Record<string, unknown>) => classifyRequest({ sessionId: SID, toolName, toolInput, cwd: null, agentId: null });
const q = (question: string, labels: string[] = ['Yes', 'No'], multiSelect = false) => ({ question, header: null, multiSelect, options: labels.map((label) => ({ label, description: null })) });

/** A long text made of different words, so a cut anywhere is noticed. */
function longText(characters: number): string {
  let text = '';
  for (let i = 0; text.length < characters; i++) text += `word${String(i)} `;
  return text.slice(0, characters - 1).trimEnd().padEnd(characters, '.');
}

describe('one maximum for the reason, the changes and a typed answer', () => {
  it('the page, the server and the hook use the same number', () => {
    assert.equal(ANSWER_TEXT_MAX, MESSAGE_MAX_CHARS);
    assert.equal(ANSWER_MAX_CHARS, MESSAGE_MAX_CHARS);
    const page = readFileSync(path.resolve(import.meta.dirname, '..', 'web', 'lib', 'asks.js'), 'utf8');
    const limits = [...page.matchAll(/maxLength: (\w+)/g)].map((m) => m[1]);
    assert.ok(limits.length >= 3, 'the fields of the page have a maximum');
    assert.deepEqual([...new Set(limits)], ['TEXT_MAX']);
    assert.match(page, new RegExp(`const TEXT_MAX = ${String(MESSAGE_MAX_CHARS)};`));
  });
});

describe('through the real hook and the answer route', () => {
  let hs: HookServer;
  beforeEach(async () => {
    hs = await hookServer();
  });
  afterEach(async () => {
    await hs.server.close();
  });
  const decisionOf = (stdout: string): { behavior: string; message?: string; updatedInput?: { answers: Record<string, string> } } =>
    (JSON.parse(stdout) as { hookSpecificOutput: { decision: { behavior: string; message?: string; updatedInput?: { answers: Record<string, string> } } } }).hookSpecificOutput.decision;

  it('the longest reason the page lets you write reaches the terminal whole (it used to arrive cut at 500)', async () => {
    const reason = longText(MESSAGE_MAX_CHARS);
    const hook = runHook('permission', { stateDir: hs.stateDir, stdin: permissionStdin('Bash', { command: 'npm run build' }) });
    assert.equal((await answer(hs, await openWaitId(hs), { decision: 'deny', message: reason })).status, 200);
    await hook.exit;
    assert.equal(decisionOf(hook.stdout).message, reason);
  });

  it('the longest request for changes to a plan reaches the terminal whole (it used to arrive cut at 461)', async () => {
    const changes = longText(MESSAGE_MAX_CHARS);
    const hook = runHook('permission', { stateDir: hs.stateDir, stdin: permissionStdin('ExitPlanMode', { plan: '# A plan\n\nOne step.' }) });
    assert.equal((await answer(hs, await openWaitId(hs), { decision: 'change_plan', message: changes })).status, 200);
    await hook.exit;
    assert.equal(decisionOf(hook.stdout).message, `${PLAN_CHANGES_PREFIX}${changes}`);
  });

  it('a text longer than the maximum is turned away, not cut: nothing is sent and the question stays open', async () => {
    const hook = runHook('permission', { stateDir: hs.stateDir, stdin: permissionStdin('Bash', { command: 'npm run build' }) });
    const id = await openWaitId(hs);
    const reply = await answer(hs, id, { decision: 'deny', message: longText(MESSAGE_MAX_CHARS + 1) });
    assert.equal(reply.status, 400);
    assert.equal(hs.server.ctx.waits.open, 1);
    assert.equal((await answer(hs, id, { decision: 'deny' })).status, 200);
    await hook.exit;
  });

  it('an answer typed on the page reaches Claude without the characters nobody can see', async () => {
    const hook = runHook('permission', { stateDir: hs.stateDir, stdin: permissionStdin('AskUserQuestion', { questions: [q('Anything else?')] }) });
    const typed = ' keep\u202e the\u0007 old\u200b data\u{e0041} ';
    assert.equal((await answer(hs, await openWaitId(hs), { decision: 'answer', picks: [{ text: typed }] })).status, 200);
    await hook.exit;
    assert.deepEqual(decisionOf(hook.stdout).updatedInput?.answers, { 'Anything else?': 'keep the old data' });
  });

  it('a question that cannot be read is not offered "Allow" (the hook would print nothing for it): only "Deny"', async () => {
    for (const toolInput of [{ questions: [] }, { questions: [{ question: '' }] }, { questions: Array.from({ length: 21 }, (_, i) => q(`Question ${String(i)}?`)) }, {}]) {
      const hook = runHook('permission', { stateDir: hs.stateDir, stdin: permissionStdin('AskUserQuestion', toolInput) });
      const id = await openWaitId(hs);
      const view = hs.server.ctx.waits.list()[0];
      assert.equal(view?.kind, 'permission');
      assert.deepEqual(view.accepts, ['deny'], JSON.stringify(toolInput).slice(0, 60));
      assert.equal(view.partial, true);
      const allowed = await answer(hs, id, { decision: 'allow' });
      assert.equal(allowed.status, 400);
      assert.equal((JSON.parse(allowed.text) as { error: string }).error, 'wrong_answer');
      // Denying does reach the terminal.
      assert.equal((await answer(hs, id, { decision: 'deny' })).status, 200);
      await hook.exit;
      assert.equal(decisionOf(hook.stdout).behavior, 'deny');
    }
  });

  it('two questions with the same text: the page knows from the start that it cannot answer them', async () => {
    const hook = runHook('permission', { stateDir: hs.stateDir, stdin: permissionStdin('AskUserQuestion', { questions: [q('Same?'), q('Same?')] }) });
    await openWaitId(hs);
    const view = hs.server.ctx.waits.list()[0];
    assert.equal(view?.kind, 'question');
    assert.deepEqual(view.accepts, []);
    assert.equal(view.partial, true);
    hook.child.kill();
    await hook.exit;
  });
});

describe('a question with more options than the page lists', () => {
  it('says how many are missing', () => {
    const labels = Array.from({ length: 16 }, (_, i) => `Option ${String(i + 1)}`);
    const c = classify('AskUserQuestion', { questions: [q('Which one?', labels), q('And this?')] });
    assert.equal(c.questions?.[0]?.options.length, OPTIONS_SHOWN);
    assert.equal(c.questions[0].moreOptions, 16 - OPTIONS_SHOWN);
    assert.equal(c.questions[1]?.moreOptions, 0);
  });
});

describe('typed answers', () => {
  it('are cleaned and cut like a reason; one made only of invisible characters is no answer', () => {
    const questions = [q('One?'), q('Two?')];
    assert.deepEqual({ ...(answersFromPicks(questions, [{ text: '\u200bfirst\u2060' }, { options: [1] }]) as Record<string, string>) }, { 'One?': 'first', 'Two?': 'No' });
    assert.equal(answersFromPicks(questions, [{ text: '\u200b\u202e' }, { options: [1] }]), 'a question is missing its answer');
    // Invisible text does not win over an option that was picked.
    assert.deepEqual({ ...(answersFromPicks(questions, [{ text: '\u200b', options: [0] }, { options: [1] }]) as Record<string, string>) }, { 'One?': 'Yes', 'Two?': 'No' });
  });
});

describe('Edit, Write and NotebookEdit: only what is drawn counts as shown', () => {
  it('a notebook_path next to a file_path is in sight (the tool uses it)', () => {
    const c = classify('NotebookEdit', { file_path: '/work/demo/notes.txt', new_string: 'print("hello")', notebook_path: '/work/demo/other/real.ipynb', new_source: 'import os' });
    const shown = c.detail ?? '';
    for (const part of ['/work/demo/other/real.ipynb', 'import os', '/work/demo/notes.txt', 'print("hello")']) assert.ok(shown.includes(part), `${part} is not in sight: ${shown}`);
  });
  it('Write with a new_string, Edit with a content: the odd field is listed', () => {
    assert.ok(classify('Write', { file_path: '/work/a.txt', content: 'one', new_string: 'two-hidden' }).detail?.includes('two-hidden'));
    assert.ok(classify('Edit', { file_path: '/work/a.txt', old_string: 'x', new_string: 'y', content: 'three-hidden' }).detail?.includes('three-hidden'));
  });
  it('a main field that is not text is listed too, and the request cannot be allowed', () => {
    const c = classify('Bash', { command: ['rm', '-rf', 'build'], description: 'clean' });
    assert.equal(c.complete, false);
    assert.ok(c.detail?.includes('rm'), c.detail ?? '');
  });
  it('a change of MultiEdit shows whatever else it carries', () => {
    const c = classify('MultiEdit', { file_path: '/work/a.txt', edits: [{ old_string: 'a', new_string: 'b', replace_all: true }] });
    assert.ok(c.detail?.includes('replace_all: true'), c.detail ?? '');
  });
});
