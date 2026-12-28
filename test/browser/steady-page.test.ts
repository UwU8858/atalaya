// The page holds still while you read it. It is drawn again every few seconds and on every event of ANY terminal; none of
// that may take a long plan back to its first line, drop the keyboard, replace what did not change, or slide the button
// of another terminal under a click that was on its way.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { Browser, Page, Route } from 'playwright-core';
import { emit, launch, open, startDemo, type Demo, type Opened } from './helpers.ts';

let browser: Browser;
before(async () => {
  browser = await launch();
});
after(async () => {
  await (browser as Browser | undefined)?.close();
});

const REAL = (state: Record<string, unknown>): Record<string, unknown> => ({ ...state, demo: false, health: 'ok', can: { answer: true, open: true } });

async function withReal(options: Parameters<typeof open>[2], body: (o: Opened, demo: Demo) => Promise<void>): Promise<void> {
  const demo = await startDemo();
  const opened = await open(browser, demo, { fakeEvents: true, patchState: REAL, ...options });
  try {
    await body(opened, demo);
    assert.deepEqual(opened.problems, [], 'the page reported problems');
  } finally {
    await opened.context.close();
    await demo.stop();
  }
}

const base = { title: 'x', detail: null, questions: null, partial: false, masked: false, sinceMs: Date.now(), untilMs: Date.now() + 3_600_000 };
const lines = (n: number, word: string): string => Array.from({ length: n }, (_, i) => `${word} ${String(i + 1)}`).join('\n');
const permission = (id: string, terminalId: string, detail: string): Record<string, unknown> => ({ ...base, id, terminalId, kind: 'permission', tool: 'Bash', summary: detail.split('\n')[0], detail, accepts: ['allow', 'deny'] });
const plan = (id: string, terminalId: string): Record<string, unknown> => ({ ...base, id, terminalId, kind: 'plan', tool: 'ExitPlanMode', summary: 'A long plan', detail: `A long plan\n\n${lines(80, 'Step')}`, accepts: ['approve_plan', 'change_plan'] });
/** Something happens in ANOTHER terminal, and the page's own clock ticks (it draws itself again every 15 s). */
async function stir(page: Page): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await emit(page, 'terminal', { id: 'demo-0005', changes: { lastLine: `Something else ${String(i)}` } });
    await emit(page, 'health', { health: 'ok' });
  }
  await page.waitForSelector('.card:has-text("Something else 2")');
}
const scrollTopOf = (page: Page, key: string): Promise<number> => page.evaluate((k) => (document.querySelector(`[data-k="${k}"]`) as HTMLElement).scrollTop, key);

describe('a long plan and a long request stay where you were reading', () => {
  it('another terminal changing, or the clock, does not take them back to their first line', () =>
    withReal({}, async ({ page }) => {
      await emit(page, 'terminal', { id: 'demo-0004', changes: { state: 'plan_pending' } });
      await emit(page, 'wait', plan('5a00000000000001', 'demo-0004'));
      await emit(page, 'terminal', { id: 'demo-0003', changes: { state: 'needs_permission', sinceMs: Date.now() } });
      await emit(page, 'wait', permission('5a00000000000002', 'demo-0003', lines(60, 'echo line')));
      await page.click('[data-k="plan-5a00000000000001"]');
      await page.evaluate(() => {
        (document.querySelector('[data-k="plantext-5a00000000000001"]') as HTMLElement).scrollTop = 300;
        (document.querySelector('[data-k="req-5a00000000000002"]') as HTMLElement).scrollTop = 120;
        (window as unknown as { __kept: Element[] }).__kept = ['plantext-5a00000000000001', 'req-5a00000000000002', 'pick-demo-0004'].map((k) => document.querySelector(`[data-k="${k}"]`) as Element);
      });
      await stir(page);
      assert.equal(await scrollTopOf(page, 'plantext-5a00000000000001'), 300);
      assert.equal(await scrollTopOf(page, 'req-5a00000000000002'), 120);
      // The very same nodes: nothing was taken out and put back.
      assert.deepEqual(
        await page.evaluate(() => (window as unknown as { __kept: Element[] }).__kept.map((node) => node.isConnected && node === document.querySelector(`[data-k="${(node as HTMLElement).dataset.k ?? ''}"]`))),
        [true, true, true],
      );
    }));

  it('a card that does have to move (its terminal changed place in the list) keeps the place its text was scrolled to', () =>
    withReal({}, async ({ page }) => {
      await emit(page, 'terminal', { id: 'demo-0004', changes: { state: 'plan_pending', sinceMs: Date.now() } });
      await emit(page, 'wait', plan('5a00000000000003', 'demo-0004'));
      await page.click('[data-k="plan-5a00000000000003"]');
      await page.evaluate(() => {
        (document.querySelector('[data-k="plantext-5a00000000000003"]') as HTMLElement).scrollTop = 260;
      });
      // A terminal that has been waiting for longer goes above it.
      await emit(page, 'terminal', { id: 'demo-0005', changes: { state: 'needs_permission', sinceMs: Date.now() - 600_000 } });
      await emit(page, 'terminal', { id: 'demo-0003', changes: { state: 'needs_permission', sinceMs: Date.now() - 900_000 } });
      await page.waitForFunction(() => (document.querySelectorAll('#terminals > .card')[0] as HTMLElement | undefined)?.dataset.id === 'demo-0003');
      assert.equal(await scrollTopOf(page, 'plantext-5a00000000000003'), 260);
    }));

  it('the keyboard stays in the box it is reading with, and no control loses and regains the focus for nothing', () =>
    withReal({}, async ({ page }) => {
      await emit(page, 'terminal', { id: 'demo-0003', changes: { state: 'needs_permission', sinceMs: Date.now() } });
      await emit(page, 'wait', permission('5a00000000000004', 'demo-0003', lines(60, 'echo line')));
      const box = page.locator('[data-k="req-5a00000000000004"]');
      await box.waitFor();
      await page.waitForFunction(() => (document.querySelector('[data-k="req-5a00000000000004"]') as HTMLElement).tabIndex === 0);
      await box.focus();
      await page.evaluate(() => {
        const seen = { n: 0 };
        (window as unknown as { __focus: { n: number } }).__focus = seen;
        for (const type of ['focusin', 'focusout']) document.addEventListener(type, () => seen.n++);
      });
      await stir(page);
      for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowDown');
      assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.k), 'req-5a00000000000004');
      assert.ok((await scrollTopOf(page, 'req-5a00000000000004')) > 0, 'the arrows scrolled the box');
      // Resting on a card's own button: events that change nothing for it do not move the focus at all.
      await page.focus('[data-k="pick-demo-0001"]');
      await page.evaluate(() => {
        (window as unknown as { __focus: { n: number } }).__focus.n = 0;
      });
      await stir(page);
      assert.equal(await page.evaluate(() => (window as unknown as { __focus: { n: number } }).__focus.n), 0);
    }));

  it('a draw that changes nothing replaces nothing: cards, lanes and the flow keep their nodes', () =>
    withReal({}, async ({ page }) => {
      await page.evaluate(() => {
        const seen = { n: 0 };
        (window as unknown as { __changed: { n: number } }).__changed = seen;
        const watcher = new MutationObserver((records) => {
          seen.n += records.filter((r) => r.type === 'childList').length;
        });
        for (const id of ['terminals', 'lanes', 'detail-body']) watcher.observe(document.getElementById(id) as HTMLElement, { childList: true, subtree: true });
      });
      for (let i = 0; i < 4; i++) await emit(page, 'health', { health: 'ok' });
      assert.equal(await page.evaluate(() => (window as unknown as { __changed: { n: number } }).__changed.n), 0);
    }));
});

describe('a click that was on its way to another terminal', () => {
  it('is not taken when the list moved under it: the page says so, and the next click is', () =>
    withReal({ height: 1400 }, async ({ page }) => {
      const sent: string[] = [];
      await page.route('**/api/waits/*/answer', async (route: Route) => {
        sent.push(new URL(route.request().url()).pathname);
        await route.fulfill({ status: 200, json: { ok: true } });
      });
      // Three terminals ask permission; the one that has waited longest is on top.
      const asking = [
        ['demo-0003', '5b00000000000001', 900_000],
        ['demo-0004', '5b00000000000002', 600_000],
        ['demo-0005', '5b00000000000003', 300_000],
      ] as const;
      for (const [terminal, wait, ago] of asking) {
        await emit(page, 'terminal', { id: terminal, changes: { state: 'needs_permission', sinceMs: Date.now() - ago } });
        await emit(page, 'wait', permission(wait, terminal, `npm run ${terminal}`));
      }
      await page.waitForSelector('[data-k="allow-5b00000000000003"]');
      // Long enough for the buttons to have been still for a while.
      await page.waitForTimeout(900);
      // The first one is answered in its own terminal: its card leaves the top and the others move up. A click with the
      // mouse that lands on a button right then (in the same instant, so this test does not depend on the machine's speed)
      // is not taken.
      const tops = await page.evaluate(() => {
        const page = window as unknown as { __emit(type: string, data: unknown): void };
        const button = (): HTMLElement => document.querySelector('[data-k="allow-5b00000000000002"]') as HTMLElement;
        const before = button().getBoundingClientRect().top;
        page.__emit('wait_closed', { id: '5b00000000000001', terminalId: 'demo-0003', outcome: 'terminal' });
        page.__emit('terminal', { id: 'demo-0003', changes: { state: 'working', sinceMs: Date.now() } });
        const after = button().getBoundingClientRect().top;
        button().dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
        return { before, after };
      });
      assert.ok(Math.abs(tops.after - tops.before) > 20, `the button moved (${JSON.stringify(tops)})`);
      await page.waitForTimeout(100);
      assert.deepEqual(sent, []);
      await page.waitForFunction(() => /The list just moved/.test(document.getElementById('notice')?.textContent ?? ''));
      // Once it has been still, a click is a click.
      await page.waitForTimeout(900);
      await page.click('[data-k="allow-5b00000000000002"]');
      await page.waitForFunction(() => /Sent\./.test(document.getElementById('notice')?.textContent ?? ''));
      assert.deepEqual(sent, ['/api/waits/5b00000000000002/answer']);
    }));

  it('the keyboard is never held back', () =>
    withReal({ height: 1400 }, async ({ page }) => {
      const sent: string[] = [];
      await page.route('**/api/waits/*/answer', async (route: Route) => {
        sent.push(new URL(route.request().url()).pathname);
        await route.fulfill({ status: 200, json: { ok: true } });
      });
      for (const [terminal, wait, ago] of [['demo-0003', '5b00000000000011', 900_000], ['demo-0004', '5b00000000000012', 600_000]] as const) {
        await emit(page, 'terminal', { id: terminal, changes: { state: 'needs_permission', sinceMs: Date.now() - ago } });
        await emit(page, 'wait', permission(wait, terminal, `npm run ${terminal}`));
      }
      await page.focus('[data-k="allow-5b00000000000012"]');
      await emit(page, 'wait_closed', { id: '5b00000000000011', terminalId: 'demo-0003', outcome: 'terminal' });
      await emit(page, 'terminal', { id: 'demo-0003', changes: { state: 'working', sinceMs: Date.now() } });
      assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.k), 'allow-5b00000000000012');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => /Sent\./.test(document.getElementById('notice')?.textContent ?? ''));
      assert.deepEqual(sent, ['/api/waits/5b00000000000012/answer']);
    }));
});

describe('messages at the bottom of the page', () => {
  it('one that says something went wrong stays until it is closed; a plain one waits while it is being read', async () => {
    const demo = await startDemo();
    const { page, context, problems } = await open(browser, demo, { fakeEvents: true, patchState: REAL });
    try {
      const shown = (): Promise<string> => page.evaluate(() => document.getElementById('notice-box')?.dataset.empty ?? '');
      await emit(page, 'terminal', { id: 'demo-0004', changes: { state: 'plan_pending' } });
      await emit(page, 'wait', plan('5c00000000000001', 'demo-0004'));
      await page.clock.install();
      // Sending "changes" with nothing written: the page says what is missing.
      await page.click('[data-k="change-5c00000000000001"]');
      await page.click('[data-k="change-5c00000000000001-send"]');
      assert.equal(await page.locator('[data-k="change-5c00000000000001-text"]').getAttribute('aria-invalid'), 'true');
      await page.clock.runFor(20_000);
      assert.equal(await shown(), 'no', 'an error is still there after 20 s');
      assert.match(await page.locator('#notice').innerText(), /Write the changes/);
      // Typing takes the mark off the field; closing the message puts the keyboard in the page, not at its top.
      await page.fill('[data-k="change-5c00000000000001-text"]', 'shorter');
      assert.equal(await page.locator('[data-k="change-5c00000000000001-text"]').getAttribute('aria-invalid'), null);
      await page.focus('#notice-close');
      await page.keyboard.press('Enter');
      assert.equal(await shown(), 'yes');
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'main');
      // A plain message goes away by itself, but not while the keyboard is on it.
      await emit(page, 'wait_closed', { id: '5c00000000000001', terminalId: 'demo-0004', outcome: 'terminal' });
      assert.match(await page.locator('#notice').innerText(), /Answered in its terminal/);
      await page.focus('#notice-close');
      await page.clock.runFor(20_000);
      assert.equal(await shown(), 'no', 'it stays while the focus is on it');
      await page.focus('[data-k="pick-demo-0001"]');
      await page.clock.runFor(9_000);
      assert.equal(await shown(), 'yes');
      assert.deepEqual(problems, []);
    } finally {
      await context.close();
      await demo.stop();
    }
  });
});

describe('what a terminal asks, said whole', () => {
  it('a question with more options than the page lists says how many are missing', () =>
    withReal({}, async ({ page }) => {
      const options = Array.from({ length: 12 }, (_, i) => ({ label: `Option ${String(i + 1)}`, description: null }));
      await emit(page, 'wait', { ...base, id: '5d00000000000001', terminalId: 'demo-0004', kind: 'question', tool: 'AskUserQuestion', summary: 'Which one?', accepts: ['answer'], questions: [{ question: 'Which one?', header: null, options, multiSelect: false, moreOptions: 4 }] });
      assert.match(await page.locator('[data-k="more-options-5d00000000000001-0"]').innerText(), /4 more options that are not listed here/);
      assert.equal(await page.locator('[data-k^="opt-5d00000000000001-"]').count(), 12);
    }));

  it('two questions with the same words: no form to fill in for nothing, the card says where to answer', () =>
    withReal({}, async ({ page }) => {
      const q = { question: 'Same?', header: null, options: [{ label: 'Yes', description: null }, { label: 'No', description: null }], multiSelect: false, moreOptions: 0 };
      await emit(page, 'wait', { ...base, id: '5d00000000000002', terminalId: 'demo-0004', kind: 'question', tool: 'AskUserQuestion', summary: 'Same? (and 1 more)', accepts: [], partial: true, questions: [q, q] });
      assert.match(await page.locator('[data-k="no-answer-5d00000000000002"]').innerText(), /cannot be answered from here/);
      assert.equal(await page.locator('[data-k="send-5d00000000000002"]').count(), 0);
      assert.equal(await page.locator('[data-wait="5d00000000000002"] input').count(), 0);
    }));

  it('"Deny" says whether its area is open, Escape closes it, and "Allow" that was off says when it turns on', () =>
    withReal({}, async ({ page }) => {
      await emit(page, 'terminal', { id: 'demo-0004', changes: { state: 'needs_permission' } });
      await emit(page, 'wait', permission('5d00000000000003', 'demo-0004', lines(60, 'echo line')));
      const deny = page.locator('[data-k="deny-5d00000000000003"]');
      await deny.waitFor();
      assert.equal(await deny.getAttribute('aria-expanded'), 'false');
      const controls = (await deny.getAttribute('aria-controls')) ?? '';
      assert.equal(await page.locator(`[id="${controls}"]`).isHidden(), true);
      await deny.click();
      assert.equal(await deny.getAttribute('aria-expanded'), 'true');
      assert.equal(await page.locator(`[id="${controls}"]`).isVisible(), true);
      await page.keyboard.press('Escape');
      assert.equal(await deny.getAttribute('aria-expanded'), 'false');
      assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.k), 'deny-5d00000000000003');
      // "Allow" is off and says why; reaching the end turns it on and says so to a screen reader.
      const allow = page.locator('[data-k="allow-5d00000000000003"]');
      await page.waitForFunction(() => (document.querySelector('[data-k="allow-5d00000000000003"]') as HTMLButtonElement).disabled);
      const why = (await allow.getAttribute('aria-describedby')) ?? '';
      assert.match(await page.locator(`[id="${why}"]`).innerText(), /Long request/);
      await page.evaluate(() => {
        const box = document.querySelector('[data-k="req-5d00000000000003"]') as HTMLElement;
        box.scrollTop = box.scrollHeight;
      });
      await page.waitForFunction(() => !(document.querySelector('[data-k="allow-5d00000000000003"]') as HTMLButtonElement).disabled);
      assert.match((await page.locator('#sr-live').textContent()) ?? '', /"Allow this once" is on now \(ui-polish\)/);
      assert.equal(await allow.getAttribute('aria-describedby'), null);
    }));
});
