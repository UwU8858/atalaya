// The demo page in a real browser: it loads without errors, an answer says it was not sent, the Compare view shows the
// reputation of every option in its three places, and it holds up on a phone, in the dark and in Spanish.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { Browser, Page } from 'playwright-core';
import { launch, open, overflowsSideways, startDemo, type Demo } from './helpers.ts';

let browser: Browser;
before(async () => {
  browser = await launch();
});
after(async () => {
  // When the browser could not start there is nothing to close (and the real reason is the one to show).
  await (browser as Browser | undefined)?.close();
});

const PENDING = '20261215-101500-a1b2c3';
const DESIGN_DONE = '20261213-091000-d35a10';
const QUICK_DONE = '20261215-084500-71a1e5';

/** Opens the Compare view (the offers live only there) on one offer. */
async function openOffer(page: Page, id: string): Promise<void> {
  await page.click('#compare-btn');
  await page.waitForSelector('[data-k="cmp-pick"]');
  await page.selectOption('[data-k="cmp-pick"]', id);
}

/** Runs a test body against a fresh demo and a fresh page, and cleans up. */
async function withDemo(options: Parameters<typeof open>[2], body: (o: Awaited<ReturnType<typeof open>>, demo: Demo) => Promise<void>): Promise<void> {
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

describe('the demo page', () => {
  it('loads: terminals, lanes of the day, the demo notice and no errors', () =>
    withDemo({}, async ({ page }) => {
      assert.match(await page.title(), /^(?:\(\d+\) )?Atalaya$/);
      assert.ok((await page.locator('.card').count()) >= 5);
      assert.match(await page.locator('body').innerText(), /Demo: everything here is invented/);
      assert.match(await page.locator('#summary').innerText(), /5 terminals today/);
      assert.ok(!(await overflowsSideways(page)));
    }));

  it('answering in the demo says nothing was sent and marks the card', () =>
    withDemo({}, async ({ page }) => {
      await page.click('[data-k="allow-de00000000000001"]');
      await page.waitForSelector('#notice-box[data-empty="no"]');
      assert.match(await page.locator('#notice').innerText(), /Demo: nothing was sent/);
      assert.match(await page.locator('.sent').first().innerText(), /Demo: nothing was sent/);
    }));

  it('opening a terminal in the demo opens nothing', () =>
    withDemo({}, async ({ page }) => {
      await page.getByRole('button', { name: 'Open a terminal' }).click();
      await page.waitForSelector('dialog[open]');
      const text = await page.locator('dialog[open]').innerText();
      assert.match(text, /demo|Demo|invented/i);
      await page.keyboard.press('Escape');
    }));
});

describe('the front page is about terminals', () => {
  it('has no offers and none of their words (offer, reputation levels, prices); the Compare button counts what waits', () =>
    withDemo({}, async ({ page }) => {
      assert.equal(await page.locator('.offer, #offers').count(), 0, 'no offer card in the main view');
      const text = await page.locator('#view-terminals').innerText();
      assert.doesNotMatch(text, /Offer|Established|Emerging|Unknown|Stale|≈ \$|Found a repository/);
      assert.match((await page.locator('#compare-btn').getAttribute('aria-label')) ?? '', /2 waiting|2 offers/);
      assert.equal((await page.locator('#compare-badge').innerText()).trim(), '2');
    }));

  it('the Compare view opens on the offer waiting for an answer, not on a finished comparison', () =>
    withDemo({}, async ({ page }) => {
      await page.click('#compare-btn');
      await page.waitForSelector('.offer');
      assert.match(await page.locator('.cmp-top .summary').innerText(), /^demo-shop · Build the pricing page/);
    }));
});

describe('the Compare view and the reputation', () => {
  it('shows the reputation on the card, in the confirmation and in the column heads, and nothing is run', () =>
    withDemo({}, async ({ page }) => {
      // 1. The card of the offer, inside the Compare view.
      await openOffer(page, PENDING);
      const card = page.locator('[data-k^="rep-20261215-101500-a1b2c3-landing-kit"]');
      assert.match(await card.innerText(), /Established/);
      assert.match(await card.innerText(), /★ 1\.2k · updated 2 weeks ago · MIT/);
      assert.match(await page.locator('[data-k^="rep-20261215-101500-a1b2c3-clean-ui"]').innerText(), /Emerging\s+★ 47 · updated 3 months ago · Apache-2\.0/);
      // 2. The confirmation dialog.
      await page.click('[data-k="offer-compare-20261215-101500-a1b2c3"]');
      const dialog = page.locator('#compare-dialog[open]');
      await dialog.waitFor();
      const text = await dialog.innerText();
      assert.match(text, /landing-kit[\s\S]*Established[\s\S]*★ 1\.2k/);
      assert.match(text, /clean-ui[\s\S]*Emerging/);
      assert.match(text, /Only repositories rated Emerging or better are offered\./);
      assert.match(text, /tiny-pricing: Unknown, ★ 3 \(below Emerging\)/);
      // Each one with its real reason: an Established repository is not "below Emerging", it was left out for its risk.
      assert.match(text, /shiny-hooks: Established, ★ 310 \(high risk in the safety scan\)/);
      assert.doesNotMatch(text, /shiny-hooks[^\n]*below Emerging/);
      // What running it means comes before the button that spends, not under the fold.
      assert.ok(text.indexOf('This runs code written by other people') < text.indexOf('Only repositories rated'), 'the warning is right under the estimate');
      assert.doesNotMatch(text, /1\.2k stars/, "the facts are not said twice");
      await page.click('[data-k="confirm-cancel"]');
      await page.waitForSelector('#compare-dialog:not([open])', { state: 'attached' });
      // 3. The head of each column of a finished comparison.
      await page.selectOption('[data-k="cmp-pick"]', DESIGN_DONE);
      await page.waitForSelector('.col');
      const heads = await page.locator('.col-head .rep').allInnerTexts();
      assert.ok(heads.length >= 2, `a reputation in each option's head: ${heads.join(' | ')}`);
      assert.ok(heads.every((h) => /Official|Established|Emerging|Unknown|Stale/.test(h)));
      assert.equal(await page.locator('.col-head .rep').count(), (await page.locator('.col').count()) - 1, 'Claude alone has none');
    }));

  it('the trust label is a word, readable to a screen reader, and the colours are distinct', () =>
    withDemo({}, async ({ page }) => {
      await openOffer(page, PENDING);
      const rep = page.locator('[data-k^="rep-20261215-101500-a1b2c3-landing-kit"]');
      const label = await rep.getAttribute('aria-label');
      assert.match(label ?? '', /^Reputation: ★ 1\.2k · updated 2 weeks ago · MIT · Established/);
      // A name is only allowed on something with a role; and what the eye gets from the tooltip (why, which repository) is in the name.
      assert.equal(await rep.getAttribute('role'), 'img');
      assert.match(label ?? '', /example-labs\/landing-kit/);
      const colorsOf = (): Promise<string[]> => page.$$eval('.trust', (nodes) => nodes.map((n) => `${n.textContent}=${getComputedStyle(n).color}`));
      const onTheOffer = await colorsOf();
      await page.selectOption('[data-k="cmp-pick"]', QUICK_DONE);
      await page.waitForSelector('.col');
      const byWord = new Map([...onTheOffer, ...(await colorsOf())].map((c) => c.split('=') as [string, string]));
      assert.ok(byWord.size >= 3);
      assert.notEqual(byWord.get('Official'), byWord.get('Stale'));
    }));

  it('in Spanish: Consolidado, actualizado hace 2 semanas', () =>
    withDemo({ locale: 'es-MX' }, async ({ page }) => {
      await page.selectOption('#lang', 'es');
      await openOffer(page, PENDING);
      const text = await page.locator('[data-k^="rep-20261215-101500-a1b2c3-landing-kit"]').innerText();
      assert.match(text, /Consolidado/);
      assert.match(text, /★ 1\.2k · actualizado hace 2 semanas · MIT/);
      await page.click('[data-k="offer-compare-20261215-101500-a1b2c3"]');
      assert.match(await page.locator('#compare-dialog[open]').innerText(), /Solo se ofrecen repositorios con nivel Emergente o mejor\./);
    }));

  it('"Run and spend" in the demo only pretends: it needs the confirmation and runs nothing real', () =>
    withDemo({}, async ({ page }) => {
      await openOffer(page, PENDING);
      await page.click('[data-k="offer-compare-20261215-101500-a1b2c3"]');
      await page.waitForSelector('#compare-dialog[open]');
      assert.match(await page.locator('#compare-dialog .warn').innerText(), /runs code written by other people on this computer/);
      await page.click('[data-k="confirm-run"]');
      await page.waitForSelector('#compare-dialog:not([open])', { state: 'attached' });
      assert.match(await page.locator('body').innerText(), /Comparing|tries/);
    }));
});

describe('the words', () => {
  it('a "?" explains terminal, agent, flow and lanes of the day, in English and Spanish, and fits a phone', async () => {
    for (const [width, height] of [[1440, 900], [390, 844]] as const) {
      await withDemo({ width, height }, async ({ page }) => {
        await page.click('#words-btn');
        const dialog = page.locator('#words-dialog[open]');
        await dialog.waitFor();
        const text = await dialog.innerText();
        for (const word of ['Terminal', 'Agent', 'Flow', 'Lanes of the day']) assert.ok(text.includes(word), word);
        assert.match(text, /one line per terminal/);
        const box = await dialog.boundingBox();
        assert.ok(box !== null && box.x >= 0 && box.x + box.width <= width);
        await page.keyboard.press('Escape');
        await page.waitForSelector('#words-dialog:not([open])', { state: 'attached' });
        await page.selectOption('#lang', 'es');
        await page.click('#words-btn');
        assert.match(await page.locator('#words-dialog[open]').innerText(), /Carriles del día[\s\S]*una línea por terminal/);
        await page.click('#words-close');
        assert.ok(!(await overflowsSideways(page)));
      });
    }
  });
});

describe('a terminal whose Node is too old', () => {
  it('says it cannot be answered from here and to update Node, in English and in Spanish', () =>
    withDemo({}, async ({ page }) => {
      const note = page.locator('[data-k="node-old-demo-0003"]');
      assert.match(await note.innerText(), /cannot be answered from here: update Node \(it has 22\.14\.0; the hooks need Node 24 or newer\)/);
      assert.equal(await page.locator('[data-k^="node-old-"]').count(), 1, 'only that terminal');
      await page.selectOption('#lang', 'es');
      assert.match(await note.innerText(), /no puede contestarse desde aquí: actualiza Node \(tiene 22\.14\.0/);
      assert.ok(!(await overflowsSideways(page)));
    }));
});

describe('an offer that came without a task', () => {
  const ID = '20261215-093000-0a5e11';
  it('is told apart by project, date, candidates and cost: no empty "Task:" and no hanging separators', () =>
    withDemo({}, async ({ page }) => {
      await openOffer(page, ID);
      const card = await page.locator('.offer', { has: page.locator(`[data-k="offer-compare-${ID}"]`) }).innerText();
      assert.match(card, /demo-api/);
      await page.click(`[data-k="offer-compare-${ID}"]`);
      const text = await page.locator('#compare-dialog[open] .dialog-intro').innerText();
      assert.match(text, /^Offer in demo-api · \S/);
      assert.doesNotMatch(text, /2026/);
      assert.match(text, /2 candidates/);
      assert.match(text, /\$2\.10/);
      assert.doesNotMatch(text, /Task:|undefined|null|[:·]\s*$/);
      await page.keyboard.press('Escape');
      const summary = await page.locator('.cmp-top .summary').innerText();
      assert.match(summary, /demo-api/);
      assert.doesNotMatch(summary, /[:·]\s*$|undefined|null/);
      const labels = await page.$$eval('[data-k="cmp-pick"] option', (o) => o.map((x) => (x.textContent).trim()));
      assert.equal(new Set(labels).size, labels.length, `the options can be told apart: ${labels.join(' | ')}`);
      for (const label of labels) assert.doesNotMatch(label, /[:·]\s*$|undefined|null|^$/, label);
    }));

  it('in Spanish it says "candidatos" and keeps the same shape', () =>
    withDemo({ locale: 'es-MX' }, async ({ page }) => {
      await page.selectOption('#lang', 'es');
      await openOffer(page, ID);
      await page.click(`[data-k="offer-compare-${ID}"]`);
      const text = await page.locator('#compare-dialog[open] .dialog-intro').innerText();
      assert.match(text, /demo-api/);
      assert.match(text, /^Oferta en demo-api · /);
      assert.match(text, /2 candidatos/);
      assert.doesNotMatch(text, /Tarea:|[:·]\s*$/);
    }));
});

describe('phone and dark mode', () => {
  it('on a 390 px phone nothing sticks out, and the columns can be swiped', () =>
    withDemo({ width: 390, height: 844 }, async ({ page }) => {
      assert.ok(!(await overflowsSideways(page)), 'the list does not overflow');
      await openOffer(page, DESIGN_DONE);
      await page.waitForSelector('.col');
      assert.ok(!(await overflowsSideways(page)), 'Compare does not overflow');
      assert.equal(await page.locator('.col-nav').first().isVisible(), true, 'previous/next buttons are shown on a phone');
      const reps = page.locator('.col-head .rep');
      assert.ok((await reps.count()) >= 2);
      const box = await reps.first().boundingBox();
      assert.ok(box !== null && box.width <= 390, 'the reputation fits in the column');
    }));

  it('in dark mode the pills keep their words and enough contrast', () =>
    withDemo({ dark: true }, async ({ page }) => {
      await openOffer(page, PENDING);
      const ratiosOf = (): Promise<{ word: string | null; ratio: number }[]> => page.$$eval('.trust', (nodes) => {
        const parse = (css: string): number[] => (/\d+(\.\d+)?/g.exec(css) === null ? [] : (css.match(/\d+(\.\d+)?/g) ?? []).slice(0, 3).map(Number));
        const lum = ([r = 0, g = 0, b = 0]: number[]): number => {
          const f = (v: number): number => {
            const s = v / 255;
            return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
          };
          return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
        };
        return nodes.map((n) => {
          const style = getComputedStyle(n);
          let bg = style.backgroundColor;
          if (/rgba\(.*, 0\)$/.test(bg) || bg === 'transparent') bg = getComputedStyle(n.parentElement ?? document.body).backgroundColor;
          const [a, b] = [lum(parse(style.color)), lum(parse(bg))];
          return { word: n.textContent, ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) };
        });
      });
      const onTheOffer = await ratiosOf();
      await page.selectOption('[data-k="cmp-pick"]', QUICK_DONE);
      await page.waitForSelector('.col');
      const ratios = [...onTheOffer, ...(await ratiosOf())];
      assert.ok(ratios.length >= 3);
      for (const { word, ratio } of ratios) assert.ok(ratio >= 4.5, `${String(word)}: contrast ${ratio.toFixed(2)}`);
    }));
});
