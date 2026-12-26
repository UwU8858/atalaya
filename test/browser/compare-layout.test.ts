// The columns of the Compare view line up: each row (made, worked, time, cost, verdict, scan, action) sits at the same
// height in every column, at 1440 px, for a design task and for a code task.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { Browser } from 'playwright-core';
import { launch, open, overflowsSideways, startDemo } from './helpers.ts';

let browser: Browser;
before(async () => {
  browser = await launch();
});
after(async () => {
  // When the browser could not start there is nothing to close (and the real reason is the one to show).
  await (browser as Browser | undefined)?.close();
});

describe('the Compare columns', () => {
  it('every row has the same vertical position in every column at 1440 px', async () => {
    const demo = await startDemo();
    const { page, context } = await open(browser, demo, { width: 1440, height: 900 });
    try {
      await page.click('#compare-btn');
      await page.waitForSelector('[data-k="cmp-pick"]');
      const options = await page.$$eval('[data-k="cmp-pick"] option', (o) => o.map((x) => (x as HTMLOptionElement).value));
      let checked = 0;
      for (const value of options) {
        await page.selectOption('[data-k="cmp-pick"]', value);
        await page.waitForTimeout(600);
        if ((await page.locator('.col').count()) === 0) continue;
        for (const row of ['head', 'made', 'worked', 'time', 'cost', 'verdict', 'scan', 'act']) {
          const tops = await page.$$eval(`.col [data-row="${row}"]`, (cells) => cells.map((c) => Math.round(c.getBoundingClientRect().top)));
          assert.ok(tops.length >= 3, `row ${row} has a cell in each column`);
          assert.equal(new Set(tops).size, 1, `row ${row} is at the same height in every column: ${tops.join(', ')}`);
        }
        checked++;
      }
      assert.ok(checked >= 2, 'a design task and a code task were checked');
    } finally {
      await context.close();
      await demo.stop();
    }
  });
});

describe('an offer without a task in the Compare view', () => {
  for (const [name, width, height] of [['desktop', 1440, 900], ['phone', 390, 844]] as const) {
    it(`the title line and the picker fit and have words at ${String(width)} px`, async () => {
      const demo = await startDemo();
      const { page, context } = await open(browser, demo, { width, height });
      try {
        await page.click('#compare-btn');
        await page.waitForSelector('[data-k="cmp-pick"]');
        await page.selectOption('[data-k="cmp-pick"]', '20261215-093000-0a5e11');
        await page.waitForSelector('.panel');
        assert.ok(!(await overflowsSideways(page)), `no sideways scroll on the ${name}`);
        const summary = (await page.locator('.cmp-top .summary').innerText()).trim();
        assert.match(summary, /^Offer in demo-api · /);
        const box = await page.locator('.cmp-top .summary').boundingBox();
        assert.ok(box !== null && box.x >= 0 && box.x + box.width <= width, 'the line stays inside the screen');
        await page.locator('#view-compare [data-k="offer-compare-20261215-093000-0a5e11"]').click();
        await page.waitForSelector('#compare-dialog[open]');
        assert.ok(!(await overflowsSideways(page)), 'the dialog does not push the page sideways');
        const dialogBox = await page.locator('#compare-dialog').boundingBox();
        assert.ok(dialogBox !== null && dialogBox.x >= 0 && dialogBox.x + dialogBox.width <= width, 'the dialog stays inside the screen');
      } finally {
        await context.close();
        await demo.stop();
      }
    });
  }
});
