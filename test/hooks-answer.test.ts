// E4, answering: the real hook client talks to a real server over the private socket, and the answer comes from the
// dashboard routes. Covers each kind of wait, "the first answer wins" in both directions, and what happens when the
// terminal gets there first.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { WAITING_FOR_YOU } from '../src/shared/state.ts';
import { answer, hookServer, openWaitId, permissionStdin, runHook, SID, sleep, until, type HookServer } from './helpers/hooks.ts';

let hs: HookServer;

beforeEach(async () => {
  hs = await hookServer();
});
afterEach(async () => {
  await hs.server.close();
});

interface Decision {
  hookSpecificOutput: { hookEventName: string; decision: { behavior: string; message?: string; interrupt?: boolean; updatedInput?: Record<string, unknown>; updatedPermissions?: unknown } };
}
const decisionOf = (stdout: string): Partial<Decision["hookSpecificOutput"]["decision"]> => (JSON.parse(stdout) as Decision).hookSpecificOutput.decision;

const BASH = { command: 'npm run build', description: 'Build the site' };
const ASK = {
  questions: [
    { question: 'Which database?', header: 'Database', multiSelect: false, options: [{ label: 'SQLite', description: 'a file' }, { label: 'Postgres', description: 'a server' }] },
    { question: 'Which extras?', header: 'Extras', multiSelect: true, options: [{ label: 'Docs' }, { label: 'Tests' }] },
  ],
};
const PLAN = { plan: '# Move the handlers\n\nSix handlers go to routes/.' };

describe('answering from the dashboard', () => {
  it('allows a permission: the terminal gets exactly an allow, nothing else', async () => {
    const hook = runHook('permission', { stateDir: hs.stateDir, stdin: permissionStdin('Bash', BASH) });
    const id = await openWaitId(hs);
    const view = hs.server.ctx.waits.list()[0];
    assert.equal(view?.kind, 'permission');
    assert.equal(view.summary, 'npm run build');
    assert.deepEqual(view.accepts, ['allow', 'deny']);
    const reply = await answer(hs, id, { decision: 'allow' });
    assert.equal(reply.status, 200);
    const exit = await hook.exit;
    assert.equal(exit.code, 0);
    assert.deepEqual(decisionOf(hook.stdout), { behavior: 'allow' });
    assert.equal(hook.stderr, '');
    assert.equal(hs.server.ctx.waits.open, 0);
  });

  it('denies with a reason, cleaned, and without interrupting', async () => {
    const hook = runHook('permission', { stateDir: hs.stateDir, stdin: permissionStdin('Bash', BASH) });
    const id = await openWaitId(hs);
    assert.equal((await answer(hs, id, { decision: 'deny', message: 'Not now\u0007, please' })).status, 200);
    await hook.exit;
    assert.deepEqual(decisionOf(hook.stdout), { behavior: 'deny', message: 'Not now, please', interrupt: false });
  });

  it('denies with a default reason when none is given', async () => {
    const hook = runHook('permission', { stateDir: hs.stateDir, stdin: permissionStdin('Bash', BASH) });
    await answer(hs, await openWaitId(hs), { decision: 'deny' });
    await hook.exit;
    assert.match(decisionOf(hook.stdout).message ?? '', /did not allow/);
  });

  it('answers a question: updatedInput is the terminal\'s own input plus the answers', async () => {
    const hook = runHook('permission', { stateDir: hs.stateDir, stdin: permissionStdin('AskUserQuestion', ASK) });
    const id = await openWaitId(hs);
    const view = hs.server.ctx.waits.list()[0];
    assert.equal(view?.kind, 'question');
    assert.equal(view.questions?.length, 2);
    assert.deepEqual(view.accepts, ['answer']);
    const reply = await answer(hs, id, { decision: 'answer', answers: { 'Which database?': 'SQLite', 'Which extras?': 'Docs, Tests' } });
    assert.equal(reply.status, 200);
    await hook.exit;
    const decision = decisionOf(hook.stdout);
    assert.equal(decision.behavior, 'allow');
    assert.deepEqual(decision.updatedInput, { ...ASK, answers: { 'Which database?': 'SQLite', 'Which extras?': 'Docs, Tests' } });
  });

  it('approves a plan with updatedInput and no permission change', async () => {
    const hook = runHook('permission', { stateDir: hs.stateDir, stdin: permissionStdin('ExitPlanMode', PLAN) });
    const id = await openWaitId(hs);
    assert.equal(hs.server.ctx.waits.list()[0]?.kind, 'plan');
    assert.equal(hs.server.ctx.waits.planPending(SID), true);
    assert.equal((await answer(hs, id, { decision: 'approve_plan' })).status, 200);
    await hook.exit;
    const decision = decisionOf(hook.stdout);
    assert.deepEqual(decision, { behavior: 'allow', updatedInput: PLAN });
    assert.equal((decision as Record<string, unknown>).updatedPermissions, undefined);
    assert.equal(hs.server.ctx.waits.planPending(SID), false);
  });

  it('asks for changes to a plan as a denial with the request, and needs the request written', async () => {
    const hook = runHook('permission', { stateDir: hs.stateDir, stdin: permissionStdin('ExitPlanMode', PLAN) });
    const id = await openWaitId(hs);
    const empty = await answer(hs, id, { decision: 'change_plan' });
    assert.equal(empty.status, 400);
    assert.equal(hs.server.ctx.waits.open, 1, 'a rejected answer leaves the wait open');
    assert.equal((await answer(hs, id, { decision: 'change_plan', message: 'Split step 2' })).status, 200);
    await hook.exit;
    assert.deepEqual(decisionOf(hook.stdout), { behavior: 'deny', message: 'The user asks for changes to the plan: Split step 2', interrupt: false });
  });

  it('refuses an answer that does not fit the kind of wait, and keeps waiting', async () => {
    const hook = runHook('permission', { stateDir: hs.stateDir, stdin: permissionStdin('AskUserQuestion', ASK) });
    const id = await openWaitId(hs);
    assert.equal((await answer(hs, id, { decision: 'allow' })).status, 400, 'a plain allow cannot answer a question');
    assert.equal((await answer(hs, id, { decision: 'approve_plan' })).status, 400);
    const missing = await answer(hs, id, { decision: 'answer', answers: { 'Which database?': 'SQLite' } });
    assert.equal(missing.status, 400);
    const stranger = await answer(hs, id, { decision: 'answer', answers: { 'Which database?': 'x', 'Another question?': 'y' } });
    assert.equal(stranger.status, 400);
    assert.equal(hs.server.ctx.waits.open, 1);
    hook.child.kill();
    await hook.exit;
  });

  it('publishes wait and wait_closed to the dashboard, and lists the wait in the snapshot', async () => {
    const events: { type: string; data: unknown }[] = [];
    const original = hs.server.ctx.hub.publish.bind(hs.server.ctx.hub);
    hs.server.ctx.hub.publish = (type, data) => {
      events.push({ type, data });
      original(type, data);
    };
    const hook = runHook('permission', { stateDir: hs.stateDir, stdin: permissionStdin('Bash', BASH) });
    const id = await openWaitId(hs);
    const snapshot = (await import('../src/server/app.ts')).buildSnapshot(hs.server.ctx);
    assert.deepEqual(snapshot.waits.map((w) => w.id), [id]);
    assert.deepEqual(snapshot.can, { answer: true, open: false });
    await answer(hs, id, { decision: 'allow' });
    await hook.exit;
    assert.deepEqual(events.map((e) => e.type), ['wait', 'wait_closed']);
    assert.deepEqual(events[1]?.data, { id, terminalId: SID, outcome: 'answered' });
  });
});

describe('the first answer wins', () => {
  it('the terminal answered first: its state left "waiting", the hook is let go empty-handed and a later dashboard answer is 409', async () => {
    const hook = runHook('permission', { stateDir: hs.stateDir, stdin: permissionStdin('Bash', BASH) });
    const id = await openWaitId(hs);
    hs.server.ctx.waits.onTerminalState(SID, 'needs_permission');
    hs.server.ctx.waits.onTerminalState(SID, 'working');
    const exit = await hook.exit;
    assert.equal(exit.code, 0);
    assert.equal(hook.stdout, '', 'no decision is printed: the terminal keeps its own answer');
    assert.equal(hook.stderr, '');
    const late = await answer(hs, id, { decision: 'allow' });
    assert.equal(late.status, 409);
    assert.equal((JSON.parse(late.text) as { error: string }).error, 'wait_closed');
  });

  it('a state that never showed "waiting" does not close the wait (the registry may lag behind the hook)', async () => {
    const hook = runHook('permission', { stateDir: hs.stateDir, stdin: permissionStdin('Bash', BASH) });
    const id = await openWaitId(hs);
    hs.server.ctx.waits.onTerminalState(SID, 'working');
    await sleep(150);
    assert.equal(hs.server.ctx.waits.open, 1);
    assert.equal((await answer(hs, id, { decision: 'allow' })).status, 200);
    await hook.exit;
  });

  it('a terminal that was already waiting when the hook arrived counts as having been seen waiting', async () => {
    await hs.server.close();
    const states = new Map<string, string>([[SID, 'needs_permission']]);
    const { quietSource } = await import('./helpers/hooks.ts');
    hs = await hookServer({ source: quietSource(states) });
    const hook = runHook('permission', { stateDir: hs.stateDir, stdin: permissionStdin('Bash', BASH) });
    await openWaitId(hs);
    hs.server.ctx.waits.onTerminalState(SID, 'ready');
    await hook.exit;
    assert.equal(hook.stdout, '');
  });

  it('the hook went away (its process died): the wait closes as "terminal" and a late answer is 409', async () => {
    const hook = runHook('permission', { stateDir: hs.stateDir, stdin: permissionStdin('Bash', BASH) });
    const id = await openWaitId(hs);
    hook.child.kill('SIGKILL');
    await hook.exit;
    await until(() => hs.server.ctx.waits.open === 0);
    assert.equal((await answer(hs, id, { decision: 'allow' })).status, 409);
  });

  it('two answers at once: exactly one is 200 and the hook prints exactly that one', async () => {
    const hook = runHook('permission', { stateDir: hs.stateDir, stdin: permissionStdin('Bash', BASH) });
    const id = await openWaitId(hs);
    const [a, b] = await Promise.all([answer(hs, id, { decision: 'allow' }), answer(hs, id, { decision: 'deny', message: 'no' })]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    await hook.exit;
    assert.equal(decisionOf(hook.stdout).behavior, a.status === 200 ? 'allow' : 'deny');
  });

  it('Stop, UserPromptSubmit and SessionEnd of the session let its waits go', async () => {
    for (const event of ['stop', 'user-prompt-submit', 'session-end']) {
      const hook = runHook('permission', { stateDir: hs.stateDir, stdin: permissionStdin('Bash', BASH) });
      await openWaitId(hs);
      const sent = runHook(event, { stateDir: hs.stateDir, stdin: JSON.stringify({ session_id: SID, prompt: 'secret words' }) });
      assert.equal((await sent.exit).code, 0);
      assert.equal(sent.stdout, '');
      assert.equal(sent.stderr, '');
      await hook.exit;
      assert.equal(hook.stdout, '', event);
      await until(() => hs.server.ctx.waits.open === 0);
    }
  });

  it('SessionStart does not close anything, and events from another session do not either', async () => {
    const hook = runHook('permission', { stateDir: hs.stateDir, stdin: permissionStdin('Bash', BASH) });
    await openWaitId(hs);
    await runHook('session-start', { stateDir: hs.stateDir, stdin: JSON.stringify({ session_id: SID }) }).exit;
    await runHook('stop', { stateDir: hs.stateDir, stdin: JSON.stringify({ session_id: '22222222-2222-4222-8222-222222222222' }) }).exit;
    await sleep(100);
    assert.equal(hs.server.ctx.waits.open, 1);
    hook.child.kill();
    await hook.exit;
  });

  it('the deadline passes: the wait is let go empty-handed (the terminal asks as usual)', async () => {
    // The server lets go 15 s before the client's deadline: a client deadline of 15.4 s is 0.4 s of wait.
    const hook = runHook('permission', { stateDir: hs.stateDir, stdin: permissionStdin('Bash', BASH), env: { ATALAYA_HOOK_DEADLINE_MS: '15400' } });
    const id = await openWaitId(hs);
    const exit = await hook.exit;
    assert.equal(exit.code, 0);
    assert.equal(hook.stdout, '');
    const late = await answer(hs, id, { decision: 'allow' });
    assert.equal(late.status, 409);
  });

  it('stopping Atalaya lets every hook go without a decision', async () => {
    const hook = runHook('permission', { stateDir: hs.stateDir, stdin: permissionStdin('Bash', BASH) });
    await openWaitId(hs);
    await hs.server.close();
    const exit = await hook.exit;
    assert.equal(exit.code, 0);
    assert.equal(hook.stdout, '');
    assert.equal(hook.stderr, '');
    hs = await hookServer(); // the afterEach closes one
  });
});

it('every state the page treats as "waiting for you" is also what the wait service watches', () => {
  assert.deepEqual([...WAITING_FOR_YOU].sort(), ['asking', 'needs_permission', 'plan_pending', 'waits_in_terminal']);
});
