// The live connection of the page: what each event the server sends does to the page, and what the page does when the
// connection breaks, comes back, or was never allowed. The page's EventSource is replaced by one the test drives.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { Browser } from 'playwright-core';
import { emit, failStream, launch, open, startDemo, type Demo, type Opened } from './helpers.ts';

let browser: Browser;
before(async () => {
  browser = await launch();
});
after(async () => {
  // When the browser could not start there is nothing to close (and the real reason is the one to show).
  await (browser as Browser | undefined)?.close();
});

async function withLive(options: Parameters<typeof open>[2], body: (o: Opened, demo: Demo) => Promise<void>): Promise<void> {
  const demo = await startDemo();
  const opened = await open(browser, demo, { fakeEvents: true, ...options });
  try {
    await body(opened, demo);
    assert.deepEqual(opened.problems, [], 'the page reported problems');
  } finally {
    await opened.context.close();
    await demo.stop();
  }
}

const banner = (o: Opened): Promise<string> => o.page.locator('#banner').innerText();
const NEW_TERMINAL = { id: 'live-0009', name: 'new-thing', project: 'demo-new', branch: 'main', state: 'working', lastLine: 'Starting', sinceMs: Date.now() };

describe('what each event does to the page', () => {
  it('terminal: a change updates the card, a new one appears, a removed one goes, and the summary follows', () =>
    withLive({}, async (o) => {
      const { page } = o;
      const before = await page.locator('.card').count();
      await emit(page, 'terminal', { id: 'demo-0001', changes: { state: 'ready', lastLine: 'All done', sinceMs: Date.now() } });
      assert.match(await page.locator('.card', { hasText: 'docs-site' }).innerText(), /Ready/);
      await emit(page, 'terminal', { id: NEW_TERMINAL.id, changes: NEW_TERMINAL });
      await page.waitForSelector('.card:has-text("new-thing")');
      assert.equal(await page.locator('.card').count(), before + 1);
      assert.match(await page.locator('#summary').innerText(), /terminals today/);
      await emit(page, 'terminal', { id: NEW_TERMINAL.id, removed: true });
      assert.equal(await page.locator('.card').count(), before);
      assert.match(await page.title(), /^(?:\(\d+\) )?Atalaya$/);
    }));

  it('health: the banner says Claude Code is missing, that reading fails, and goes back to the demo notice', () =>
    withLive({}, async (o) => {
      await emit(o.page, 'health', { health: 'no_claude' });
      assert.match(await banner(o), /Claude Code is not installed here/);
      await emit(o.page, 'health', { health: 'failing' });
      assert.match(await banner(o), /cannot read your terminals right now/);
      await emit(o.page, 'health', { health: 'demo' });
      assert.match(await banner(o), /Demo: everything here is invented/);
    }));

  it('flow: a changed flow is drawn, an emptied one is removed', () =>
    withLive({}, async (o) => {
      const { page } = o;
      await page.locator('[data-k="pick-demo-0002"]').click();
      const nodes = [
        { id: 'root', parentId: null, kind: 'session', label: 'api-refactor', state: 'working', startedMs: Date.now() - 60_000, endedMs: null, summary: null },
        { id: 'sub-x', parentId: 'root', kind: 'subagent', label: 'A brand new helper', state: 'working', startedMs: Date.now() - 30_000, endedMs: null, summary: 'Reading files' },
      ];
      await emit(page, 'flow', { id: 'demo-0002', nodes });
      await page.waitForSelector('#detail:has-text("A brand new helper")');
      await emit(page, 'flow', { id: 'demo-0002', nodes: [] });
      assert.doesNotMatch(await page.locator('#detail').innerText(), /A brand new helper/);
    }));

  it('notices: a terminal with an old Node gets its note, and loses it when the list says so', () =>
    withLive({}, async (o) => {
      const { page } = o;
      await emit(page, 'notices', [{ id: 'demo-0001', reason: 'node', node: '20.1.0' }]);
      await page.waitForSelector('[data-k="node-old-demo-0001"]');
      assert.equal(await page.locator('[data-k="node-old-demo-0003"]').count(), 0);
      await emit(page, 'notices', []);
      assert.equal(await page.locator('[data-k^="node-old-"]').count(), 0);
    }));

  it('wait and wait_closed: an ask shows up on its card and goes away when the terminal answers it', () =>
    withLive({}, async (o) => {
      const { page } = o;
      const wait = { id: 'ab00000000000001', terminalId: 'demo-0004', kind: 'permission', tool: 'WebFetch', title: 'x', summary: 'https://example.com/docs', detail: 'https://example.com/docs', questions: null, accepts: ['allow', 'deny'], partial: false, sinceMs: Date.now(), untilMs: Date.now() + 3_600_000 };
      await emit(page, 'wait', wait);
      await page.waitForSelector('[data-k="allow-ab00000000000001"]');
      assert.match(await page.locator('[data-wait="ab00000000000001"]').innerText(), /Wants to open a web page/);
      await emit(page, 'wait_closed', { id: wait.id, terminalId: wait.terminalId, outcome: 'terminal' });
      assert.equal(await page.locator('[data-k="allow-ab00000000000001"]').count(), 0);
    }));

  it('compare: a new summary changes the badge on the Compare button', () =>
    withLive({}, async (o) => {
      const { page } = o;
      assert.equal((await page.locator('#compare-badge').innerText()).trim(), '2');
      await emit(page, 'compare', { pluginFound: true, canRun: true, busyId: null, offers: [], problem: null, lastError: null, budgetPerRun: 3 });
      await page.waitForSelector('#compare-badge[hidden]', { state: 'attached' });
    }));

  it('snapshot: it replaces everything the page knew', () =>
    withLive({}, async (o) => {
      const { page } = o;
      await emit(page, 'snapshot', { demo: true, health: 'demo', terminals: [NEW_TERMINAL], flows: {}, history: {}, waits: [], notices: [], can: { answer: false, open: false } });
      await page.waitForSelector('.card:has-text("new-thing")');
      assert.equal(await page.locator('.card').count(), 1);
    }));
});

describe('when the connection breaks', () => {
  it('it says it is reconnecting, then that Atalaya is not answering, and recovers when the stream opens again', () =>
    withLive({}, async (o) => {
      const { page } = o;
      await page.clock.install();
      await failStream(page);
      assert.match(await banner(o), /Reconnecting to Atalaya/);
      await page.clock.runFor(16_000);
      assert.match(await banner(o), /Atalaya is not answering/);
      await page.evaluate(() => {
        const sources = (window as unknown as { __sources: { listeners: Record<string, ((e: unknown) => void)[]> }[] }).__sources;
        for (const fn of sources.at(-1)?.listeners.open ?? []) fn({});
      });
      assert.match(await banner(o), /Demo: everything here is invented/);
    }));

  it('a stream the browser closed: it asks the server, and listens again when the session is still good', () =>
    withLive({}, async (o) => {
      const { page } = o;
      const before = await page.evaluate(() => (window as unknown as { __sources: unknown[] }).__sources.length);
      await failStream(page, true);
      await page.waitForFunction((n) => (window as unknown as { __sources: unknown[] }).__sources.length > n, before);
    }));

  it('a stream the server refused (the session is gone): the banner asks for the link', () =>
    withLive({}, async (o) => {
      const { page } = o;
      await page.route('**/api/session', (route) => route.fulfill({ status: 401, json: { error: 'no' } }));
      await failStream(page, true);
      await page.waitForFunction(() => document.querySelector('#banner-title')?.textContent === 'Atalaya was restarted');
      // What the page showed belongs to the run that is gone: it is taken away, not left looking alive (cards, a summary
      // that says "3 are waiting for you", a question that can no longer be answered).
      assert.equal(await page.locator('.card').count(), 0);
      assert.equal(await page.locator('#view-terminals').isHidden(), true);
      assert.equal(await page.locator('#summary').isHidden(), true);
      assert.equal(await page.locator('#open-btn').isDisabled(), true);
      assert.equal(await page.locator('#compare-btn').isDisabled(), true);
      assert.equal(await page.title(), 'Atalaya');
      assert.ok(o.problems.some((p) => p.startsWith('401')));
      o.problems.length = 0;
    }));

  it('a page opened without its link shows only how to get one: no empty panels, no buttons that give a wrong reason', async () => {
    const demo = await startDemo();
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await page.goto(new URL('/', demo.url).href);
      await page.waitForFunction(() => document.querySelector('#banner-title')?.textContent === 'Open Atalaya from its link');
      assert.equal(await page.locator('#view-terminals').isHidden(), true);
      assert.equal(await page.locator('#open-btn').isDisabled(), true);
      assert.equal(await page.locator('#compare-btn').isDisabled(), true);
      assert.doesNotMatch(await page.locator('body').innerText(), /The lanes fill in|When a terminal starts|No comparisons yet/);
    } finally {
      await context.close();
      await demo.stop();
    }
  });

  it('Atalaya went away: the banner says so, and keeps trying', () =>
    withLive({}, async (o) => {
      const { page } = o;
      await page.route('**/api/session', (route) => route.abort());
      await failStream(page, true);
      await page.waitForFunction(() => document.querySelector('#banner-title')?.textContent === 'Atalaya is not answering');
      o.problems.length = 0;
    }));

  it('shutdown: the page says Atalaya stopped', () =>
    withLive({}, async (o) => {
      await emit(o.page, 'shutdown', {});
      assert.match(await banner(o), /Atalaya stopped/);
      await failStream(o.page);
      assert.match(await banner(o), /Atalaya stopped/, 'a stopped Atalaya stays stopped');
    }));
});

describe('opening the page', () => {
  it('a link that was already used says so, and a tab with no link says to open the link', async () => {
    const demo = await startDemo();
    const first = await open(browser, demo);
    try {
      const context = await browser.newContext({ reducedMotion: 'reduce' });
      try {
        const used = await context.newPage();
        await used.goto(demo.url);
        await used.waitForFunction(() => document.querySelector('#banner-title')?.textContent === 'That link was already used');
        const bare = await context.newPage();
        await bare.goto(new URL(demo.url).origin);
        await bare.waitForFunction(() => document.querySelector('#banner-title')?.textContent === 'Open Atalaya from its link');
      } finally {
        await context.close();
      }
    } finally {
      await first.context.close();
      await demo.stop();
    }
  });
});
