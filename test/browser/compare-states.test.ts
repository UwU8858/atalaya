// The Compare view in the situations the demo does not show on its own: no plugin, view-only, a failed offer, another
// comparison running, and a run or a dismissal that the server refuses. The summary is changed through the `compare` event.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { Browser, Page } from 'playwright-core';
import { emit, launch, open, startDemo, type Demo, type Opened } from './helpers.ts';

let browser: Browser;
before(async () => {
  browser = await launch();
});
after(async () => {
  // When the browser could not start there is nothing to close (and the real reason is the one to show).
  await (browser as Browser | undefined)?.close();
});

type Summary = { offers: Record<string, unknown>[]; [key: string]: unknown };

async function withCompare(body: (o: Opened, summary: Summary, demo: Demo) => Promise<void>, allowProblems = false): Promise<void> {
  const demo = await startDemo();
  const opened = await open(browser, demo, { fakeEvents: true });
  try {
    const summary = (await opened.page.evaluate(async () => {
      const response = await fetch('/api/state', { headers: { 'X-Atalaya-CSRF': sessionStorage.getItem('atalaya-csrf') ?? '' } });
      return ((await response.json()) as { compare: unknown }).compare;
    })) as Summary;
    await body(opened, summary, demo);
    if (!allowProblems) assert.deepEqual(opened.problems, [], 'the page reported problems');
  } finally {
    await opened.context.close();
    await demo.stop();
  }
}

const PENDING = '20261215-101500-a1b2c3';
const show = async (page: Page, id: string): Promise<void> => {
  await page.click('#compare-btn');
  await page.waitForSelector('[data-k="cmp-pick"]');
  await page.selectOption('[data-k="cmp-pick"]', id);
};

describe('the Compare view when it cannot run', () => {
  it('without the plugin it says how to install it, and cannot be run or dismissed', () =>
    withCompare(async ({ page }, summary) => {
      await emit(page, 'compare', { ...summary, pluginFound: false });
      await show(page, PENDING);
      assert.match(await page.locator('#view-compare').innerText(), /The critical-thinking plugin was not found/);
      assert.equal(await page.locator(`[data-k="offer-compare-${PENDING}"]`).isDisabled(), true);
      assert.equal(await page.locator(`[data-k="offer-dismiss-${PENDING}"]`).isDisabled(), true);
    }));

  it('view-only says so; a problem with the plugin\'s files and the last error are shown', () =>
    withCompare(async ({ page }, summary) => {
      await emit(page, 'compare', { ...summary, canRun: false, problem: 'newer_schema', lastError: { offerId: PENDING, message: 'It stopped at try 2' } });
      await show(page, PENDING);
      const text = await page.locator('#view-compare').innerText();
      assert.match(text, /view-only mode, so it cannot run comparisons/);
      assert.match(text, /It stopped at try 2/);
      assert.equal(await page.locator(`[data-k="offer-compare-${PENDING}"]`).isDisabled(), true);
    }));

  it('a failed offer says so and offers to try again; another run in progress blocks the button and says why', () =>
    withCompare(async ({ page }, summary) => {
      const [first, ...rest] = summary.offers;
      assert.ok(first !== undefined);
      await emit(page, 'compare', { ...summary, offers: [{ ...first, status: 'failed', error: 'plugin exited 2' }, ...rest] });
      await show(page, String(first.id));
      const text = await page.locator('#view-compare').innerText();
      assert.match(text, /The last comparison did not finish\. plugin exited 2/);
      assert.match(text, /Try again/);
      const other = rest.find((o) => o.status === 'pending');
      assert.ok(other !== undefined);
      await emit(page, 'compare', { ...summary, busyId: String(other.id), offers: [{ ...first, status: 'failed', error: null }, ...rest] });
      assert.match(await page.locator('#view-compare').innerText(), /Another comparison is running\. Only one at a time\./);
      assert.equal(await page.locator(`[data-k="offer-compare-${String(first.id)}"]`).isDisabled(), true);
    }));
});

describe('a comparison in progress', () => {
  it('shows a lane per option with the tries so far, and the badge says it runs', () =>
    withCompare(async ({ page }, summary) => {
      const pending = summary.offers.find((o) => o.id === PENDING);
      assert.ok(pending !== undefined);
      const running = {
        ...pending,
        status: 'running',
        progress: {
          state: 'running',
          runsTotal: 6,
          runsDone: 3,
          current: { arm: 'landing-kit', rep: 2 },
          costUsdSoFar: 0.42,
          elapsedS: 95,
          runs: [
            { arm: 'baseline', rep: 1, status: 'ok', success: true, costUsd: 0.1 },
            { arm: 'baseline', rep: 2, status: 'ok', success: false, costUsd: 0.1 },
            { arm: 'landing-kit', rep: 1, status: 'error', success: null, costUsd: null },
          ],
        },
      };
      await emit(page, 'compare', { ...summary, busyId: PENDING, offers: summary.offers.map((o) => (o.id === PENDING ? running : o)) });
      assert.equal(await page.locator('#compare-badge').getAttribute('data-running'), 'yes');
      await page.click('#compare-btn');
      await page.waitForSelector('.lanes2');
      assert.equal(await page.locator('.lane2').count(), 3, 'Claude alone and two options');
      assert.match(await page.locator('#view-compare').innerText(), /3 of 6|3\/6|3 /);
    }));
});

describe('running and dismissing when the server says no', () => {
  it('a refused run says why INSIDE the dialog and keeps it; a dismissal that fails says why', () =>
    withCompare(
      async ({ page }) => {
        await show(page, PENDING);
        await page.route('**/api/compare/*/run', (route) => route.fulfill({ status: 409, json: { message: 'Another comparison is running' } }));
        await page.click(`[data-k="offer-compare-${PENDING}"]`);
        await page.click('[data-k="confirm-run"]');
        // Inside the dialog, as an alert: under an open dialog the rest of the page cannot be reached or read out.
        const problem = page.locator('#compare-dialog [data-k="confirm-error"]');
        await problem.waitFor();
        assert.match(await problem.innerText(), /Another comparison is running/);
        assert.equal(await problem.getAttribute('role'), 'alert');
        assert.ok(await page.locator('#compare-dialog').evaluate((d: HTMLDialogElement) => d.open), 'the dialog stays');
        await page.unroute('**/api/compare/*/run');
        await page.route('**/api/compare/*/run', (route) => route.abort());
        await page.click('[data-k="confirm-run"]');
        await page.waitForFunction(() => /Atalaya did not answer/.test(document.querySelector('#compare-dialog [data-k="confirm-error"]')?.textContent ?? ''));
        await page.click('[data-k="confirm-cancel"]');
        await page.route('**/api/compare/*/dismiss', (route) => route.fulfill({ status: 500, json: { message: 'Could not dismiss it' } }));
        await page.click(`[data-k="offer-dismiss-${PENDING}"]`);
        await page.waitForFunction(() => /Could not dismiss it/.test(document.getElementById('notice')?.textContent ?? ''));
      },
      true,
    ));
});

describe('adopting an option', () => {
  it('shows what to type, copies a line (or selects it when copying is not allowed) and closes', () =>
    withCompare(async ({ page, context }) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      await show(page, '20261213-091000-d35a10');
      await page.waitForSelector('.col');
      await page.click('[data-k="adopt-landing-kit"]');
      const sheet = page.locator('#adopt-dialog[open]');
      await sheet.waitFor();
      assert.match(await sheet.innerText(), /landing-kit/);
      assert.match(await sheet.innerText(), /\/plugin uninstall landing-kit/);
      await sheet.locator('button.small').first().click();
      // Copied where the browser allows it; where it does not, the line is selected instead.
      await page.waitForFunction(() => /Copied/.test(document.querySelector('#adopt-dialog button.small')?.textContent ?? '') || (getSelection()?.toString() ?? '') !== '');
      await page.evaluate(() => {
        Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('no')) }, configurable: true });
      });
      await sheet.locator('button.small').nth(1).click();
      assert.notEqual(await page.evaluate(() => getSelection()?.toString() ?? ''), '', 'the line is selected so Ctrl+C works');
      await page.click('[data-k="adopt-close"]');
      await page.waitForSelector('#adopt-dialog:not([open])', { state: 'attached' });
    }));
});
