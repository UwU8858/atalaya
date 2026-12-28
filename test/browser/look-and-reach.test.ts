// What the page looks like and what a finger, a keyboard or a narrow window can reach: the hour marks of the lanes never
// write over the word "now", a phone's buttons are big enough to hit, the theme is right from the first paint, a dialog on
// a short window does not hide the field being filled in, and the Compare view keeps the keyboard where it was.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { Browser, Page } from 'playwright-core';
import { launch, open, overflowsSideways, startDemo, type Demo, type Opened } from './helpers.ts';

let browser: Browser;
before(async () => {
  browser = await launch();
});
after(async () => {
  await (browser as Browser | undefined)?.close();
});

const PENDING = '20261215-101500-a1b2c3';
const DESIGN_DONE = '20261213-091000-d35a10';
const QUICK_DONE = '20261215-084500-71a1e5';

async function withDemo(options: Parameters<typeof open>[2], body: (o: Opened, demo: Demo) => Promise<void>): Promise<void> {
  const demo = await startDemo();
  const opened = await open(browser, demo, options);
  try {
    await body(opened, demo);
    assert.deepEqual(opened.problems, [], 'the page reported problems');
  } finally {
    await opened.context.close();
    await demo.stop();
  }
}
async function openOffer(page: Page, id: string): Promise<void> {
  await page.click('#compare-btn');
  await page.waitForSelector('[data-k="cmp-pick"]');
  await page.selectOption('[data-k="cmp-pick"]', id);
}

describe('the hour marks of the lanes', () => {
  it('never touch the word "now", at any minute of the hour, on two phone widths and on a desk', async () => {
    const demo = await startDemo();
    const context = await browser.newContext({ viewport: { width: 360, height: 800 }, locale: 'en-US', reducedMotion: 'reduce' });
    try {
      const page = await context.newPage();
      await page.goto(demo.url);
      await page.waitForSelector('#lanes .lane');
      for (const width of [360, 390, 1440]) {
        await page.setViewportSize({ width, height: 800 });
        for (const minute of [2, 7, 31, 58]) {
          // The page's clock says it is this minute of the hour (the demo's own times are the server's; only the place of
          // the marks matters here).
          const at = new Date();
          at.setMinutes(minute, 0, 0);
          await page.clock.setFixedTime(at);
          await page.reload();
          await page.waitForSelector('#lanes .lane');
          const gaps = await page.evaluate(() => {
            const labels = [...document.querySelectorAll('#hours span')].map((node) => ({ text: node.textContent, box: node.getBoundingClientRect() })).sort((a, b) => a.box.left - b.box.left);
            return labels.slice(1).map((label, i) => ({ pair: `${labels[i]?.text ?? ''}|${label.text}`, gap: label.box.left - (labels[i]?.box.right ?? 0) }));
          });
          assert.ok(gaps.length >= 1 || width < 400, 'there are hour marks');
          for (const { pair, gap } of gaps) assert.ok(gap >= 4, `${String(width)} px, minute ${String(minute)}: "${pair}" are ${gap.toFixed(1)} px apart`);
          assert.ok(!(await overflowsSideways(page)));
        }
      }
    } finally {
      await context.close();
      await demo.stop();
    }
  });
});

describe('a phone', () => {
  it('every button a finger has to hit is at least 44 px tall, and "Compare" does not sit alone on a line of its own', () =>
    withDemo({ width: 390, height: 844, touch: true }, async ({ page }) => {
      const small = async (selector: string): Promise<string[]> =>
        page.locator(selector).evaluateAll((nodes) =>
          nodes
            .filter((node) => (node as HTMLElement).offsetParent !== null)
            .map((node) => ({ name: node.textContent.trim().slice(0, 30) || node.id, height: node.getBoundingClientRect().height }))
            .filter((b) => b.height < 43.5)
            .map((b) => `${b.name}: ${b.height.toFixed(1)}`),
        );
      assert.deepEqual(await small('.card button.btn, .card .choice, .card summary, .top .tools button, .top .tools select, #lanes-more, #notice-close'), []);
      // The four controls of the header share two rows, edge to edge.
      const tools = await page.locator('.top .tools > *').evaluateAll((nodes) => nodes.filter((n) => (n as HTMLElement).offsetParent !== null).map((n) => n.getBoundingClientRect().toJSON() as { top: number; right: number }));
      const rows = new Set(tools.map((b) => Math.round(b.top)));
      assert.ok(rows.size <= 2, `the header's controls are on ${String(rows.size)} rows`);
      assert.ok(Math.max(...tools.map((b) => b.right)) > 390 - 40, 'they reach the right edge');
      // The Compare view too: the picker, the copy buttons of the "adopt" sheet.
      await openOffer(page, DESIGN_DONE);
      await page.waitForSelector('.col');
      assert.deepEqual(await small('[data-k="cmp-pick"], .col .btn, .col-nav'), []);
      await page.locator('[data-k="adopt-landing-kit"]').click();
      await page.waitForSelector('#adopt-dialog[open]');
      assert.deepEqual(await small('#adopt-dialog button'), []);
      // "Copy" stays on one line, inside the sheet (it used to be squeezed to two letters per line).
      const copies = await page.locator('#adopt-dialog button.small').evaluateAll((nodes) => nodes.map((n) => ({ height: n.getBoundingClientRect().height, right: n.getBoundingClientRect().right, lines: n.getClientRects().length, wraps: n.scrollHeight > n.clientHeight + 2 })));
      for (const copy of copies) assert.ok(copy.height <= 60 && copy.right <= 390 && !copy.wraps, JSON.stringify(copy));
      assert.ok(!(await overflowsSideways(page)));
      // Each "Copy" says which line it copies.
      const names = await page.locator('#adopt-dialog button.small').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('aria-label') ?? ''));
      assert.ok(names.length > 1 && new Set(names).size === names.length && names.every((n) => n.startsWith('Copy: ')), names.join(' | '));
    }));
});

describe('the theme', () => {
  it('is set before the first paint: a dark system never sees a white page first', async () => {
    const demo = await startDemo();
    const context = await browser.newContext({ colorScheme: 'dark', locale: 'en-US' });
    try {
      const page = await context.newPage();
      // The page's modules never arrive: what is on screen is what the first paint has.
      await page.route('**/app.js', () => undefined);
      await page.goto(demo.url, { waitUntil: 'commit' });
      await page.waitForFunction(() => document.documentElement.dataset.theme !== undefined);
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
      const background = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      const [r = 255, g = 255, b = 255] = (background.match(/\d+/g) ?? []).map(Number);
      assert.ok(r + g + b < 200, `the page starts dark (${background})`);
      // The name of the product is in the page itself, not written by a script.
      assert.equal((await page.locator('.brand').textContent())?.trim(), 'Atalaya');
    } finally {
      await context.close();
      await demo.stop();
    }
  });

  it('in dark mode "there is no page to show" has enough contrast', () =>
    withDemo({ dark: true }, async ({ page }) => {
      await openOffer(page, QUICK_DONE);
      await page.waitForSelector('.col .diff');
      const ratio = await page.locator('.col .diff').first().evaluate((box) => {
        // A try that changed no file says so with these very words, in this very place.
        const node = document.createElement('p');
        node.className = 'nopage';
        node.textContent = 'No file changed';
        box.append(node);
        const parse = (css: string): number[] => (css.match(/\d+(\.\d+)?/g) ?? []).slice(0, 3).map(Number);
        const lum = ([r = 0, g = 0, b = 0]: number[]): number => {
          const f = (v: number): number => {
            const s = v / 255;
            return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
          };
          return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
        };
        let holder: Element | null = node;
        let bg = 'rgba(0, 0, 0, 0)';
        while (holder !== null && (/rgba\(.*, 0\)$/.test(bg) || bg === 'transparent')) {
          bg = getComputedStyle(holder).backgroundColor;
          holder = holder.parentElement;
        }
        const [a, b] = [lum(parse(getComputedStyle(node).color)), lum(parse(bg))];
        return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      });
      assert.ok(ratio >= 4.5, `contrast ${ratio.toFixed(2)}`);
    }));
});

describe('a short window (a phone on its side, a zoomed laptop)', () => {
  it('the field being filled in is never under the buttons of the dialog', () =>
    withDemo({ width: 640, height: 360 }, async ({ page }) => {
      await page.click('#open-btn');
      await page.waitForSelector('#open-dialog[open]');
      for (const name of ['folderId', 'subfolder', 'name', 'task']) {
        await page.focus(`#open-dialog [name="${name}"]`);
        const hidden = await page.evaluate(() => {
          const field = (document.activeElement as HTMLElement).getBoundingClientRect();
          const dialog = (document.getElementById('open-dialog') as HTMLElement).getBoundingClientRect();
          const top = document.elementFromPoint(field.left + field.width / 2, Math.min(field.bottom - 3, dialog.bottom - 1));
          return { inView: field.top >= dialog.top - 1 && field.bottom <= dialog.bottom + 1, covered: top !== null && top !== document.activeElement && top.closest('.dialog-foot, .dialog-actions') !== null };
        });
        assert.deepEqual(hidden, { inView: true, covered: false }, name);
      }
    }));

  it('the confirmation of a comparison says what running means before the button, without scrolling on a laptop', () =>
    withDemo({ width: 1366, height: 768 }, async ({ page }) => {
      await openOffer(page, PENDING);
      await page.click(`[data-k="offer-compare-${PENDING}"]`);
      await page.waitForSelector('#compare-dialog[open]');
      const seen = await page.evaluate(() => {
        const warn = (document.querySelector('#compare-dialog .warn') as HTMLElement).getBoundingClientRect();
        const dialog = (document.getElementById('compare-dialog') as HTMLElement).getBoundingClientRect();
        const run = (document.querySelector('#compare-dialog [type="submit"]') as HTMLElement).getBoundingClientRect();
        return { warnInView: warn.top >= dialog.top && warn.bottom <= Math.min(dialog.bottom, window.innerHeight), beforeRun: warn.bottom <= run.top };
      });
      assert.deepEqual(seen, { warnInView: true, beforeRun: true });
    }));
});

describe('the Compare view and the keyboard', () => {
  it('choosing another offer with the arrow keys keeps the focus on the picker', () =>
    withDemo({}, async ({ page }) => {
      await page.click('#compare-btn');
      await page.waitForSelector('[data-k="cmp-pick"]');
      await page.focus('[data-k="cmp-pick"]');
      const before = await page.locator('[data-k="cmp-pick"]').inputValue();
      await page.keyboard.press('ArrowDown');
      await page.waitForFunction((value) => (document.querySelector('[data-k="cmp-pick"]') as HTMLSelectElement).value !== value, before);
      assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.k), 'cmp-pick');
      await page.keyboard.press('ArrowDown');
      assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.k), 'cmp-pick');
    }));

  it('the strong button is the one the result points to; the button of the header says the words it shows', () =>
    withDemo({}, async ({ page }) => {
      const nav = page.locator('#compare-btn');
      const shown = (await nav.innerText()).replace(/\s+/g, ' ').trim();
      const name = (await nav.getAttribute('aria-label')) ?? shown;
      assert.ok(name.toLowerCase().startsWith(shown.toLowerCase().split(' ')[0] ?? ''), `"${name}" starts with what is seen ("${shown}")`);
      assert.ok(name.toLowerCase().includes(shown.toLowerCase()), `"${name}" contains "${shown}"`);
      // A result with no clear winner: "Keep Claude alone" is the strong one, no "Adopt" is.
      await openOffer(page, DESIGN_DONE);
      await page.waitForSelector('.col');
      const strong = await page.locator('.col .btn.prim').evaluateAll((nodes) => nodes.map((n) => (n as HTMLElement).dataset.k ?? ''));
      const best = await page.locator('.col .mark.best, .col [data-mark="best"]').count();
      if (best === 0) assert.deepEqual(strong, ['keep-alone']);
      else assert.equal(strong.length, 1);
      // The screen title is the page's h1; the view does not repeat it in sight.
      assert.equal((await page.locator('#page-title').innerText()).trim(), 'Compare');
      assert.equal(await page.locator('h1').count(), 1);
    }));
});

describe('a very wide screen', () => {
  it('uses its width: more than two columns of cards at 5120 px', () =>
    withDemo({ width: 5120, height: 1440 }, async ({ page }) => {
      const lefts = await page.locator('#terminals > .card').evaluateAll((nodes) => new Set(nodes.map((n) => Math.round(n.getBoundingClientRect().left))).size);
      assert.ok(lefts >= 3, `${String(lefts)} columns of cards`);
      const used = await page.evaluate(() => (document.querySelector('.wrap') as HTMLElement).getBoundingClientRect().width / window.innerWidth);
      assert.ok(used > 0.6, `the page uses ${(used * 100).toFixed(0)} % of the screen`);
      assert.ok(!(await overflowsSideways(page)));
    }));
});
