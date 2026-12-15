// The columns of the Compare view line up: the "Worked" row sits at the same height in every column (1440 px wide).
// Needs a real browser, so it only runs when COMPARE_TEST_PLAYWRIGHT (path of the playwright-core package) and
// COMPARE_TEST_CHROMIUM (path of a Chromium binary) are set; otherwise it is skipped. `npm test` removes ATALAYA_* names.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, it } from 'node:test';

const core = process.env.COMPARE_TEST_PLAYWRIGHT;
const chromium = process.env.COMPARE_TEST_CHROMIUM;
const skip = core === undefined || chromium === undefined ? 'set COMPARE_TEST_PLAYWRIGHT and COMPARE_TEST_CHROMIUM to run it' : false;
// Only the parts of playwright-core this test uses.
interface Page {
  goto(url: string): Promise<unknown>;
  click(selector: string): Promise<unknown>;
  waitForSelector(selector: string): Promise<unknown>;
  waitForTimeout(ms: number): Promise<unknown>;
  selectOption(selector: string, value: string): Promise<unknown>;
  $$eval<T>(selector: string, fn: (items: never[]) => T): Promise<T>;
  locator(selector: string): { count(): Promise<number> };
}
interface Browser {
  newPage(options: { viewport: { width: number; height: number } }): Promise<Page>;
  close(): Promise<void>;
}
interface Engine {
  launch(options: { executablePath: string }): Promise<Browser>;
}
const root = path.resolve(import.meta.dirname, '..');

function startDemo(): Promise<{ url: string; stop: () => void }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(root, 'bin', 'atalaya.js'), '--demo', '--no-open', '--port', '0'], { stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', (d: Buffer) => {
      out += d.toString();
      const m = /(http:\/\/localhost:\d+\/#k=\S+)/.exec(out);
      if (m !== null) resolve({ url: m[1] as string, stop: () => {
          child.kill();
        },
      });
    });
    child.on('exit', (c) => { reject(new Error(`atalaya exited with ${String(c)}`)); });
  });
}

describe('the Compare columns', { skip }, () => {
  it('the Worked row has the same vertical position in every column at 1440 px, for a design and a code task', async () => {
    const { chromium: engine } = createRequire(import.meta.url)(core as string) as { chromium: Engine };
    const demo = await startDemo();
    const browser = await engine.launch({ executablePath: chromium as string });
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      await page.goto(demo.url);
      await page.click('#compare-btn');
      await page.waitForSelector('[data-k="cmp-pick"]');
      const options = await page.$$eval('[data-k="cmp-pick"] option', (o) => (o as { value: string }[]).map((x) => x.value));
      let checked = 0;
      for (const value of options) {
        await page.selectOption('[data-k="cmp-pick"]', value);
        await page.waitForTimeout(1200);
        if ((await page.locator('.col').count()) === 0) continue;
        for (const row of ['head', 'made', 'worked', 'time', 'cost', 'verdict', 'scan', 'act']) {
          const tops = await page.$$eval(`.col [data-row="${row}"]`, (cells) => (cells as { getBoundingClientRect(): { top: number } }[]).map((c) => Math.round(c.getBoundingClientRect().top)));
          assert.ok(tops.length >= 3, `row ${row} has a cell in each column`);
          assert.equal(new Set(tops).size, 1, `row ${row} is at the same height in every column: ${tops.join(', ')}`);
        }
        checked++;
      }
      assert.ok(checked >= 2, 'a design task and a code task were checked');
    } finally {
      await browser.close();
      demo.stop();
    }
  });
});
