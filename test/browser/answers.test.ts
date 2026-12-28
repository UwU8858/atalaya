// Answering from the page for real (a page that is not the demo, so it sends): each kind of ask, what is sent, and what the
// page says when the server answers yes, "already answered", an error, or nothing. And the "Open a terminal" form.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { Browser, Page, Route } from 'playwright-core';
import { emit, launch, open, startDemo, type Demo, type Opened } from './helpers.ts';

let browser: Browser;
before(async () => {
  browser = await launch();
});
after(async () => {
  // When the browser could not start there is nothing to close (and the real reason is the one to show).
  await (browser as Browser | undefined)?.close();
});

/** The first state, said not to be the demo and to allow answering and opening. */
const REAL = (state: Record<string, unknown>): Record<string, unknown> => ({ ...state, demo: false, health: 'ok', can: { answer: true, open: true } });

async function withReal(options: Parameters<typeof open>[2], body: (o: Opened, demo: Demo) => Promise<void>, allowProblems = false): Promise<void> {
  const demo = await startDemo();
  const opened = await open(browser, demo, { fakeEvents: true, patchState: REAL, ...options });
  try {
    await body(opened, demo);
    if (!allowProblems) assert.deepEqual(opened.problems, [], 'the page reported problems');
  } finally {
    await opened.context.close();
    await demo.stop();
  }
}

/** Takes over the answer endpoint: records what the page sends and replies as told. */
async function takeOver(page: Page, path: string, reply: (route: Route) => Promise<void> | void): Promise<unknown[]> {
  const sent: unknown[] = [];
  await page.route(path, async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    sent.push(route.request().postDataJSON());
    await reply(route);
  });
  return sent;
}
const ok = (route: Route): Promise<void> => route.fulfill({ status: 200, json: { ok: true } });

const base = { terminalId: 'demo-0004', title: 'x', detail: null, questions: null, partial: false, sinceMs: Date.now(), untilMs: Date.now() + 3_600_000 };
const permission = { ...base, id: 'cd00000000000001', kind: 'permission', tool: 'Bash', summary: 'ls -la', detail: 'ls -la', accepts: ['allow', 'deny'] };
const plan = { ...base, id: 'cd00000000000002', kind: 'plan', tool: 'ExitPlanMode', summary: 'Rename the helpers', detail: 'Rename the helpers\n\n1. One\n2. Two', accepts: ['approve_plan', 'change_plan'] };
const oneQuestion = { ...base, id: 'cd00000000000003', kind: 'question', tool: 'AskUserQuestion', summary: 'Which one?', accepts: ['answer'], questions: [{ question: 'Which one?', header: 'Pick', options: [{ label: 'Red', description: 'The warm one' }, { label: 'Blue', description: '' }], multiSelect: false }] };
const twoQuestions = {
  ...base,
  id: 'cd00000000000004',
  kind: 'question',
  tool: 'AskUserQuestion',
  summary: 'Two things',
  accepts: ['answer'],
  questions: [
    { question: 'Which colour?', header: 'A', options: [{ label: 'Red', description: 'warm' }, { label: 'Blue', description: '' }], multiSelect: false },
    { question: 'Which extras?', header: 'B', options: [{ label: 'Dark mode', description: '' }, { label: 'Print', description: '' }], multiSelect: true },
  ],
};

describe('answering a permission', () => {
  it('allow: sends it, and the card says it was sent', () =>
    withReal({}, async ({ page }) => {
      const sent = await takeOver(page, '**/api/waits/*/answer', ok);
      await emit(page, 'wait', permission);
      await page.click(`[data-k="allow-${permission.id}"]`);
      await page.waitForSelector('.sent');
      assert.deepEqual(sent, [{ decision: 'allow' }]);
      assert.match(await page.locator('#notice').innerText(), /Sent\. The terminal goes on by itself\./);
    }));

  it('deny with a reason: the reason travels; cancel closes the box without sending', () =>
    withReal({}, async ({ page }) => {
      const sent = await takeOver(page, '**/api/waits/*/answer', ok);
      await emit(page, 'wait', permission);
      await page.click(`[data-k="deny-${permission.id}"]`);
      await page.fill('.more:not([hidden]) textarea', 'dropped');
      await page.click(`[data-k="deny-${permission.id}-cancel"]`);
      assert.equal(sent.length, 0);
      await page.click(`[data-k="deny-${permission.id}"]`);
      await page.fill('.more:not([hidden]) textarea', '  not now  ');
      await page.click(`[data-k="deny-${permission.id}-send"]`);
      await page.waitForSelector('.sent');
      assert.deepEqual(sent, [{ decision: 'deny', message: 'not now' }]);
    }));

  it('deny without a reason sends only the decision', () =>
    withReal({}, async ({ page }) => {
      const sent = await takeOver(page, '**/api/waits/*/answer', ok);
      await emit(page, 'wait', permission);
      await page.click(`[data-k="deny-${permission.id}"]`);
      await page.click(`[data-k="deny-${permission.id}-send"]`);
      await page.waitForSelector('.sent');
      assert.deepEqual(sent, [{ decision: 'deny' }]);
    }));

  it('says what happened when it was already answered, when the server refuses, and when it does not answer', () =>
    withReal(
      {},
      async ({ page }) => {
        await emit(page, 'wait', permission);
        const notice = page.locator('#notice');
        const outcomes: [number | 'abort', RegExp][] = [
          [409, /already answered, probably in its terminal/],
          [404, /already answered/],
          [400, /Too long to send/],
          ['abort', /Nothing was sent: Atalaya is not answering/],
        ];
        for (const [status, expected] of outcomes) {
          await page.unroute('**/api/waits/*/answer');
          await takeOver(page, '**/api/waits/*/answer', (route) => (status === 'abort' ? route.abort() : route.fulfill({ status, json: { message: 'Too long to send' } })));
          await page.click(`[data-k="allow-${permission.id}"]`);
          await page.waitForFunction(() => document.querySelector('#notice')?.textContent !== '');
          assert.match(await notice.innerText(), expected, String(status));
          assert.equal(await page.locator('.sent').count(), 0, 'nothing is marked as sent');
          await page.click('#notice-close');
          assert.equal(await notice.textContent(), '', 'the close button clears the message');
        }
      },
      true,
    ));

  it('a part that was hidden or cut: no "Allow", an explanation, and Deny still works', () =>
    withReal({}, async ({ page }) => {
      await emit(page, 'wait', { ...permission, partial: true });
      await page.waitForSelector(`[data-k="deny-${permission.id}"]`);
      assert.equal(await page.locator(`[data-k="allow-${permission.id}"]`).count(), 0);
      assert.match(await page.locator(`[data-wait="${permission.id}"] .note`).first().innerText(), /Part of this was hidden/);
    }));

  it('a run that only watches: it says to answer in the terminal and offers no button', () =>
    withReal({ patchState: (s) => ({ ...REAL(s), can: { answer: false, open: false } }) }, async ({ page }) => {
      await emit(page, 'wait', permission);
      await page.waitForSelector(`[data-wait="${permission.id}"]`);
      assert.match(await page.locator(`[data-wait="${permission.id}"]`).innerText(), /Answer it in its terminal: this run of Atalaya only watches/);
      assert.equal(await page.locator(`[data-k="allow-${permission.id}"]`).count(), 0);
    }));

  it('the kind of tool is said in words, for a file, an edit, a subagent, a connector and anything else', () =>
    withReal({}, async ({ page }) => {
      const cases: [string, RegExp][] = [
        ['Write', /create or overwrite a file/],
        ['MultiEdit', /change a file/],
        ['Task', /start a subagent/],
        ['mcp__shop__order', /run "order" on the connector "shop"/],
        ['Glob', /use Glob/],
      ];
      for (const [i, [tool, words]] of cases.entries()) {
        const id = `cd0000000000010${String(i)}`;
        await emit(page, 'wait', { ...permission, id, tool });
        await page.waitForSelector(`[data-k="allow-${id}"]`);
        assert.match(await page.locator(`[data-wait="${id}"]`).innerText(), words, tool);
      }
    }));
});

describe('answering a plan', () => {
  it('shows the whole plan, approves it, or asks for changes with a message', () =>
    withReal({}, async ({ page }) => {
      const sent = await takeOver(page, '**/api/waits/*/answer', ok);
      await emit(page, 'wait', plan);
      await page.click(`[data-k="plan-${plan.id}"]`);
      assert.match(await page.locator('[data-wait] pre').innerText(), /1\. One/);
      await page.click(`[data-k="change-${plan.id}"]`);
      await page.fill('.more:not([hidden]) textarea', 'Keep the old names');
      await page.click(`[data-k="change-${plan.id}-send"]`);
      await page.waitForSelector('.sent');
      assert.deepEqual(sent, [{ decision: 'change_plan', message: 'Keep the old names' }]);
      await emit(page, 'wait_closed', { id: plan.id, terminalId: plan.terminalId, outcome: 'answered' });
      await emit(page, 'wait', { ...plan, id: 'cd00000000000009' });
      await page.click('[data-k="approve-cd00000000000009"]');
      await page.waitForFunction(() => document.querySelectorAll('.sent').length > 0);
      assert.deepEqual(sent.at(-1), { decision: 'approve_plan' });
    }));
});

describe('answering a question', () => {
  it('one question: each option is a button; "something else" sends what you typed, and nothing when it is empty', () =>
    withReal({}, async ({ page }) => {
      const sent = await takeOver(page, '**/api/waits/*/answer', ok);
      await emit(page, 'wait', oneQuestion);
      assert.match(await page.locator(`[data-k="opt-${oneQuestion.id}-0"]`).innerText(), /Red\s+The warm one/);
      await page.click(`[data-k="other-${oneQuestion.id}"]`);
      await page.click(`[data-k="other-${oneQuestion.id}-send"]`);
      assert.equal(sent.length, 0, 'an empty answer is not sent');
      await page.fill('.more:not([hidden]) input', 'Green');
      await page.click(`[data-k="other-${oneQuestion.id}-send"]`);
      await page.waitForSelector('.sent');
      assert.deepEqual(sent, [{ decision: 'answer', picks: [{ text: 'Green' }] }]);
      await emit(page, 'wait_closed', { id: oneQuestion.id, terminalId: oneQuestion.terminalId, outcome: 'answered' });
      await emit(page, 'wait', { ...oneQuestion, id: 'cd00000000000008' });
      await page.click('[data-k="opt-cd00000000000008-1"]');
      await page.waitForFunction(() => document.querySelectorAll('.sent').length > 0);
      assert.deepEqual(sent.at(-1), { decision: 'answer', picks: [{ options: [1] }] });
    }));

  it('several questions: a form with choices and a field of your own, sent together', () =>
    withReal({}, async ({ page }) => {
      const sent = await takeOver(page, '**/api/waits/*/answer', ok);
      await emit(page, 'wait', twoQuestions);
      assert.match(await page.locator(`[data-wait="${twoQuestions.id}"]`).innerText(), /Asks you 2 questions/);
      await page.check(`[data-k="q-${twoQuestions.id}-0-1"]`);
      await page.check(`[data-k="q-${twoQuestions.id}-1-0"]`);
      await page.check(`[data-k="q-${twoQuestions.id}-1-1"]`);
      await page.click(`[data-k="send-${twoQuestions.id}"]`);
      await page.waitForSelector('.sent');
      assert.deepEqual(sent, [{ decision: 'answer', picks: [{ options: [1] }, { options: [0, 1] }] }]);
    }));

  it('several questions: what you type in "your answer" wins over the choices', () =>
    withReal({}, async ({ page }) => {
      const sent = await takeOver(page, '**/api/waits/*/answer', ok);
      await emit(page, 'wait', twoQuestions);
      await page.check(`[data-k="q-${twoQuestions.id}-0-0"]`);
      await page.fill(`[data-k="q-${twoQuestions.id}-0-other"]`, 'Purple');
      await page.click(`[data-k="send-${twoQuestions.id}"]`);
      // The second question has no answer: nothing is sent, the page says so and the keyboard goes to that question.
      await page.waitForFunction(() => /Choose an option or write an answer for every question/.test(document.getElementById('notice')?.textContent ?? ''));
      assert.equal(sent.length, 0);
      assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.k), `q-${twoQuestions.id}-1-0`);
      await page.check(`[data-k="q-${twoQuestions.id}-1-1"]`);
      await page.click(`[data-k="send-${twoQuestions.id}"]`);
      await page.waitForSelector('.sent');
      assert.deepEqual(sent, [{ decision: 'answer', picks: [{ text: 'Purple' }, { options: [1] }] }]);
    }));
});

describe('a terminal that waits in its own window', () => {
  it('shows the command to attach, and copies it (or says it could not)', () =>
    withReal(
      {},
      async ({ page, context }) => {
        await context.grantPermissions(['clipboard-read', 'clipboard-write']);
        await emit(page, 'terminal', { id: 'demo-0004', changes: { state: 'waits_in_terminal', lastLine: 'A dialog is open' } });
        const copy = page.locator('[data-k="copy-demo-0004"]');
        await copy.waitFor();
        assert.match(await page.locator('.cmd-row .cmd').innerText(), /^claude attach demo-000/);
        await copy.click();
        await page.waitForFunction(() => /Copied|Could not copy/.test(document.getElementById('notice')?.textContent ?? ''));
        assert.match(await page.locator('#notice').innerText(), /Copied\./);
        await page.evaluate(() => {
          Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('no')) }, configurable: true });
        });
        await copy.click();
        await page.waitForFunction(() => /Could not copy/.test(document.getElementById('notice')?.textContent ?? ''));
      },
      true,
    ));
});

describe('the "Open a terminal" form', () => {
  const fill = async (page: Page, name: string, task: string, sub = ''): Promise<void> => {
    await page.click('#open-btn');
    await page.waitForSelector('#open-dialog[open]');
    await page.waitForFunction(() => document.querySelectorAll('#open-folder option').length > 0);
    if (sub !== '') await page.fill('[name="subfolder"]', sub);
    await page.fill('[name="name"]', name);
    await page.fill('[name="task"]', task);
  };

  it('sends the folder, name and task, and closes saying it is opening', () =>
    withReal({}, async ({ page }) => {
      const sent = await takeOver(page, '**/api/terminals', (route) => route.fulfill({ status: 200, json: { ok: true } }));
      await fill(page, 'fix-login', ' Fix the login ', ' web/app ');
      await page.click('#open-submit');
      await page.waitForSelector('#open-dialog:not([open])', { state: 'attached' });
      assert.match(await page.locator('#notice').innerText(), /Opening fix-login\./);
      const payload = sent[0] as Record<string, string>;
      assert.equal(payload.name, 'fix-login');
      assert.equal(payload.task, 'Fix the login');
      assert.equal(payload.subfolder, 'web/app');
      assert.match(payload.folderId ?? '', /^de0000000000f00/);
    }));

  it('does not send a name that is not valid, and shows what the server says when it refuses or does not answer', () =>
    withReal(
      {},
      async ({ page }) => {
        const sent = await takeOver(page, '**/api/terminals', (route) => route.fulfill({ status: 400, json: { message: 'That folder is not allowed' } }));
        await fill(page, 'Not Valid!', 'x');
        await page.click('#open-submit');
        assert.equal(sent.length, 0);
        await page.fill('[name="name"]', 'fine-name');
        await page.click('#open-submit');
        await page.waitForSelector('#open-error:not([hidden])');
        assert.match(await page.locator('#open-error').innerText(), /That folder is not allowed/);
        assert.ok(await page.locator('#open-dialog').evaluate((d: HTMLDialogElement) => d.open), 'the form stays open');
        await page.unroute('**/api/terminals');
        await takeOver(page, '**/api/terminals', (route) => route.abort());
        await page.click('#open-submit');
        await page.waitForFunction(() => /not answering/.test(document.getElementById('open-error')?.textContent ?? ''));
        await page.click('#open-cancel');
        await page.waitForSelector('#open-dialog:not([open])', { state: 'attached' });
      },
      true,
    ));

  it('a run that cannot open terminals says how to turn it on, and only offers to close', () =>
    withReal({ patchState: (s) => ({ ...REAL(s), can: { answer: true, open: false } }) }, async ({ page }) => {
      await page.click('#open-btn');
      await page.waitForSelector('#open-dialog[open]');
      const intro = await page.locator('#open-intro').innerText();
      assert.match(intro, /Opening terminals is off in this run[\s\S]*--folder \/path/);
      // The command itself is not named: the README starts Atalaya with `npm start --`, and there is no `atalaya` to type.
      assert.doesNotMatch(intro, /atalaya --folder|the atalaya command/);
      assert.equal(await page.locator('#open-submit').isHidden(), true);
      assert.equal((await page.locator('#open-cancel').innerText()).trim(), 'Close');
      await page.keyboard.press('Escape');
    }));

  it('a run that only watches says THAT is why, not that folders are missing', () =>
    withReal({ patchState: (s) => ({ ...REAL(s), can: { answer: false, open: false } }) }, async ({ page }) => {
      await page.click('#open-btn');
      await page.waitForSelector('#open-dialog[open]');
      const intro = await page.locator('#open-intro').innerText();
      assert.match(intro, /only watches[\s\S]*--view-only/);
      assert.doesNotMatch(intro, /--folder/);
      await page.keyboard.press('Escape');
    }));

  it('in the demo it only says what it would have done', async () => {
    const demo = await startDemo();
    const { page, context, problems } = await open(browser, demo);
    try {
      await fill(page, 'fix-login', 'Fix it', 'web');
      await page.click('#open-submit');
      await page.waitForSelector('#open-dialog:not([open])', { state: 'attached' });
      assert.match(await page.locator('#notice').innerText(), /Demo: nothing was opened\. A real run would start fix-login in demo-projects\/web\./);
      // A sub-folder a real run refuses is refused by the demo too (it used to say "a real run would start it in demo-projects/../../etc").
      await fill(page, 'fix-login', 'Fix it', '../../etc');
      await page.click('#open-submit');
      await page.waitForFunction(() => /not valid/.test(document.getElementById('open-error')?.textContent ?? ''));
      assert.equal(await page.locator('#open-dialog').evaluate((d) => (d as HTMLDialogElement).open), true);
      await page.keyboard.press('Escape');
      // Each terminal of the demo has its own command to attach (the five used to read "claude attach demo-000").
      const commands: string[] = [];
      for (const id of ['demo-0004', 'demo-0005']) {
        await page.locator(`[data-k="pick-${id}"]`).click();
        await page.waitForFunction((k) => document.querySelector(`[data-k="${k}"]`)?.getAttribute('aria-current') === 'true', `pick-${id}`);
        commands.push(await page.locator('#detail .cmd-row .cmd').innerText());
      }
      assert.deepEqual(commands, ['claude attach demo-0004', 'claude attach demo-0005']);
      assert.deepEqual(problems, []);
    } finally {
      await context.close();
      await demo.stop();
    }
  });
});

describe('choosing a terminal', () => {
  it('on a phone, choosing a card takes you to its flow', () =>
    withReal({ width: 390, height: 844 }, async ({ page }) => {
      await page.locator('[data-k="pick-demo-0004"]').click();
      await page.waitForFunction(() => document.querySelector('[data-k="pick-demo-0004"]')?.getAttribute('aria-current') === 'true');
      assert.match(await page.locator('#detail').innerText(), /ui-polish/);
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'detail');
    }));
});
