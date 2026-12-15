// The columns of the Compare view line up: each row (made, worked, time, cost, verdict, scan, action) sits at the same
// height in every column, at 1440 px, for a design task and for a code task.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { Browser } from 'playwright-core';
import { launch, open, startDemo } from './helpers.ts';

let browser: Browser;
before(async () => {
  browser = await launch();
});
after(async () => {
  await browser.close();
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
