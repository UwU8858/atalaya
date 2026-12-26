// Answering a question from the page. The page only has the question and its options as they were CLEANED for the screen
// (secrets masked, invisible characters out, long text cut), so it answers by position; the server puts the terminal's
// own words in. Before this, the page sent the cleaned words back and every question whose text had been touched by
// the cleaning ("token: ...", more than 500 characters, an emoji with a joiner...) could only be answered in the terminal.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { buildOutput, questionsOf, type PermissionInput } from '../plugin/hooks/protocol.ts';
import { classifyRequest } from '../src/hooks/classify.ts';
import { answersFromPicks } from '../src/hooks/service.ts';
import type { AnswerPick, WaitQuestion } from '../src/shared/waits.ts';
import { answer, hookServer, openWaitId, permissionStdin, runHook, SID, sleep, until, type HookServer } from './helpers/hooks.ts';
import { random } from './helpers/random.ts';

interface Asked {
  question: string;
  header?: string;
  multiSelect?: boolean;
  options: { label: string; description?: string }[];
}
const q = (question: string, labels: string[] = ['Yes', 'No'], multiSelect = false): Asked => ({ question, header: 'h', multiSelect, options: labels.map((label) => ({ label, description: 'd' })) });

/** What the page sends for the questions it was shown: the first option, or every option when several may be chosen. */
const picksLikeThePage = (shown: readonly WaitQuestion[]): AnswerPick[] => shown.map((s) => ({ options: s.multiSelect ? s.options.map((_, i) => i) : [0] }));
/** What the terminal expects back for those picks. */
const expected = (asked: readonly Asked[]): Record<string, string> => Object.fromEntries(asked.map((a) => [a.question, a.multiSelect === true ? a.options.map((o) => o.label).join(', ') : (a.options[0]?.label ?? '')]));

const JOINER = '\u200d';
const HARD_CASES: readonly (readonly [string, Asked[]])[] = [
  ['a plain question', [q('Which database should we use?')]],
  ['a question longer than what the page shows', [q(`Context: ${'word '.repeat(120)}Which one?`)]],
  ['words that look like a secret ("token: refresh")', [q('Where should the token: refresh flow live?')]],
  ['"password: reset"', [q('Should the password: reset page be public?')]],
  ['Spanish "clave: primaria"', [q('¿Cuál uso como clave: primaria?')]],
  ['a question that ends with a line break', [q('Which one?\n')]],
  ['an emoji made with a joiner in the question', [q(`Who reviews it \u{1F469}${JOINER}\u{1F4BB}?`)]],
  ['an option longer than what the page shows', [q('Pick', ['A'.repeat(201), 'B'])]],
  ['an option with two spaces', [q('Pick', ['npm  ci', 'B'])]],
  ['an option that looks like a secret', [q('Pick', ['token=abcdef123', 'B'])]],
  ['an option with an emoji made with a joiner', [q('Pick', [`\u{1F468}${JOINER}\u{1F4BB} dev`, 'B'])]],
  ['several options, one with a comma', [q('Pick', ['a, b', 'c'], true)]],
  ['two questions', [q('One?'), q('Two?')]],
  ['a question called __proto__', [q('__proto__')]],
  ['questions called constructor and toString', [q('constructor'), q('toString')]],
];

const input = (questions: readonly Asked[]): PermissionInput => ({ sessionId: SID, toolName: 'AskUserQuestion', toolInput: { questions }, cwd: null, agentId: null });

/** The whole trip without processes: what the page is shown -> its picks -> the server's answers -> the hook's output. */
function roundTrip(asked: readonly Asked[]): Record<string, string> {
  const request = input(asked);
  const shown = classifyRequest(request).questions;
  assert.ok(shown !== null, 'the request is a question');
  const original = questionsOf(request.toolInput);
  assert.ok(original !== null);
  const answers = answersFromPicks(original, picksLikeThePage(shown));
  assert.equal(typeof answers, 'object', typeof answers === 'string' ? answers : '');
  const built = buildOutput(request, JSON.stringify({ v: 1, decision: 'answer', answers }));
  assert.ok(built.ok, built.ok ? '' : built.reason);
  const out = JSON.parse(built.output) as { hookSpecificOutput: { decision: { updatedInput: { answers: Record<string, string> } } } };
  return out.hookSpecificOutput.decision.updatedInput.answers;
}

describe('picks become the terminal\'s own words', () => {
  for (const [name, asked] of HARD_CASES) {
    it(name, () => {
      assert.deepEqual({ ...roundTrip(asked) }, expected(asked));
    });
  }

  it('free text wins over the options, and is trimmed', () => {
    const original = questionsOf({ questions: [q('Which one?'), q('And?', ['a', 'b'], true)] }) ?? [];
    assert.deepEqual({ ...(answersFromPicks(original, [{ options: [1], text: '  neither  ' }, { options: [1, 0, 1] }]) as Record<string, string>) }, { 'Which one?': 'neither', 'And?': 'a, b' });
  });

  it('says what is wrong with picks that do not fit the questions', () => {
    const original = questionsOf({ questions: [q('Which one?')] }) ?? [];
    for (const [picks, problem] of [
      [[], /one answer per question/],
      ['nope', /one answer per question/],
      [[{}], /missing its answer/],
      [[{ options: [] }], /missing its answer/],
      [[{ text: '   ' }], /missing its answer/],
      [[{ options: [2] }], /does not exist/],
      [[{ options: [-1] }], /does not exist/],
      [[{ options: [0.5] }], /does not exist/],
      [[{ options: ['0'] }], /does not exist/],
      [[{ options: [0, 1] }], /one option only/],
      [[{ text: 7 }], /not text/],
      [[null], /not an object/],
      [[[0]], /not an object/],
    ] as const) {
      const result = answersFromPicks(original, picks);
      assert.match(typeof result === 'string' ? result : 'accepted', problem, JSON.stringify(picks));
    }
    // Only the options the page shows can be picked (the first twelve).
    const many = questionsOf({ questions: [q('Pick', Array.from({ length: 30 }, (_, i) => `o${String(i)}`))] }) ?? [];
    assert.equal((answersFromPicks(many, [{ options: [11] }]) as Record<string, string>).Pick, 'o11');
    assert.equal(answersFromPicks(many, [{ options: [12] }]), 'an option does not exist');
  });

  it('300 questions made of everyday words that the cleaning touches: every one can be answered, with its own words', () => {
    const r = random(1);
    const words = ['use', 'the', 'token:', 'key', 'password:', 'secret:', 'database', 'Which', 'clave:', 'refresh', 'postgres', '?', 'file', ' ', '\n', '—', 'é', 'api_key=', JOINER, '\u00ad', '  ', 'x'.repeat(90)];
    let touched = 0;
    for (let run = 0; run < 300; run++) {
      const asked: Asked[] = [];
      const seen = new Set<string>();
      for (let n = 1 + r.int(3); n > 0; n--) {
        const text = r.several(words, 2, 15).join(' ').trim();
        if (text === '' || seen.has(text)) continue;
        seen.add(text);
        asked.push(q(text, r.several(words, 2, 4).map((w, i) => `${w}${String(i)} ${r.pick(words)}`), r.int(3) === 0));
      }
      if (asked.length === 0) continue;
      const shown = classifyRequest(input(asked)).questions ?? [];
      if (shown.some((s, i) => s.question !== asked[i]?.question || s.options.some((o, k) => o.label !== asked[i]?.options[k]?.label))) touched++;
      assert.deepEqual({ ...roundTrip(asked) }, expected(asked), JSON.stringify(asked));
    }
    assert.ok(touched > 100, `the cleaning changed what is shown in ${String(touched)} of 300: the test is about those`);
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

  const answersOf = (stdout: string): Record<string, string> => (JSON.parse(stdout) as { hookSpecificOutput: { decision: { updatedInput: { answers: Record<string, string> } } } }).hookSpecificOutput.decision.updatedInput.answers;

  it('a question the cleaning changes is answered by position, and Claude gets its own words back', async () => {
    const asked = [q('Where should the token: refresh flow live?', ['token=abcdef123', 'client']), q(`Who reviews it \u{1F469}${JOINER}\u{1F4BB}?\n`, ['npm  ci', 'B'.repeat(250)], true), q('__proto__')];
    const hook = runHook('permission', { stateDir: hs.stateDir, stdin: permissionStdin('AskUserQuestion', { questions: asked }) });
    const id = await openWaitId(hs);
    const view = hs.server.ctx.waits.list()[0];
    assert.notEqual(view?.questions?.[0]?.question, asked[0]?.question, 'the page is shown a masked question');
    assert.equal(view?.questions?.[0]?.options[0]?.label, 'token=[hidden]');
    const reply = await answer(hs, id, { decision: 'answer', picks: picksLikeThePage(view.questions) });
    assert.equal(reply.status, 200, reply.text);
    assert.equal((await hook.exit).code, 0);
    assert.deepEqual({ ...answersOf(hook.stdout) }, expected(asked));
  });

  it('free text for one question and an option for the other', async () => {
    const asked = [q('Which database?', ['SQLite', 'Postgres']), q('Anything else?')];
    const hook = runHook('permission', { stateDir: hs.stateDir, stdin: permissionStdin('AskUserQuestion', { questions: asked }) });
    const id = await openWaitId(hs);
    assert.equal((await answer(hs, id, { decision: 'answer', picks: [{ options: [1] }, { text: ' keep the old data ' }] })).status, 200);
    await hook.exit;
    assert.deepEqual(answersOf(hook.stdout), { 'Which database?': 'Postgres', 'Anything else?': 'keep the old data' });
  });

  it('picks that do not fit are turned away with a code the page can translate, and the question stays open', async () => {
    const hook = runHook('permission', { stateDir: hs.stateDir, stdin: permissionStdin('AskUserQuestion', { questions: [q('Which one?')] }) });
    const id = await openWaitId(hs);
    for (const body of [{ decision: 'answer', picks: [{}] }, { decision: 'answer', picks: [{ options: [5] }] }, { decision: 'answer', picks: [] }, { decision: 'answer', picks: [{ options: [0] }], answers: { 'Which one?': 'Yes' } }, { decision: 'answer' }]) {
      const reply = await answer(hs, id, body);
      assert.equal(reply.status, 400, JSON.stringify(body));
      assert.equal((JSON.parse(reply.text) as { error: string }).error, 'invalid_answers', JSON.stringify(body));
    }
    // The route itself refuses shapes that are not picks.
    assert.equal((await answer(hs, id, { decision: 'answer', picks: [{ options: [0], extra: 1 }] })).status, 400);
    assert.equal((await answer(hs, id, { decision: 'answer', picks: [{ options: [99] }] })).status, 400);
    assert.equal(hs.server.ctx.waits.open, 1);
    assert.equal((await answer(hs, id, { decision: 'answer', picks: [{ options: [1] }] })).status, 200);
    await hook.exit;
    assert.deepEqual(answersOf(hook.stdout), { 'Which one?': 'No' });
  });

  it('two questions with the same words cannot be told apart: the page is told to use the terminal', async () => {
    const hook = runHook('permission', { stateDir: hs.stateDir, stdin: permissionStdin('AskUserQuestion', { questions: [q('Same?'), q('Same?')] }) });
    const id = await openWaitId(hs);
    const reply = await answer(hs, id, { decision: 'answer', picks: [{ options: [0] }, { options: [1] }] });
    assert.equal(reply.status, 400);
    assert.equal((JSON.parse(reply.text) as { error: string }).error, 'wrong_answer');
    hook.child.kill();
    await hook.exit;
  });
});

describe('a permission asked by a subagent', () => {
  let hs: HookServer;
  beforeEach(async () => {
    hs = await hookServer();
  });
  afterEach(async () => {
    await hs.server.close();
  });
  const fromAgent = (agentId: string | null): string => JSON.stringify({ session_id: SID, tool_name: 'Bash', tool_input: { command: 'ls' }, ...(agentId === null ? {} : { agent_id: agentId }) });

  for (const event of ['stop', 'user-prompt-submit'] as const) {
    it(`stays on the page when the terminal's own turn sends "${event}", and can still be answered`, async () => {
      const own = runHook('permission', { stateDir: hs.stateDir, stdin: fromAgent(null) });
      await openWaitId(hs);
      const sub = runHook('permission', { stateDir: hs.stateDir, stdin: fromAgent('abc123') });
      const subId = await openWaitId(hs, 2);
      hs.server.ctx.waits.handleEvent({ session_id: SID, event });
      await until(() => hs.server.ctx.waits.open === 1);
      await sleep(100);
      assert.deepEqual(hs.server.ctx.waits.list().map((w) => w.id), [subId], 'the terminal\'s own wait ended, the subagent\'s did not');
      assert.equal((await own.exit).code, 0);
      assert.equal(own.stdout, '');
      assert.equal((await answer(hs, subId, { decision: 'allow' })).status, 200);
      await sub.exit;
      assert.match(sub.stdout, /"behavior":"allow"/);
    });
  }

  it('ends with the session', async () => {
    const sub = runHook('permission', { stateDir: hs.stateDir, stdin: fromAgent('abc123') });
    await openWaitId(hs);
    hs.server.ctx.waits.handleEvent({ session_id: SID, event: 'session-end' });
    await until(() => hs.server.ctx.waits.open === 0);
    assert.equal((await sub.exit).code, 0);
    assert.equal(sub.stdout, '');
  });
});
