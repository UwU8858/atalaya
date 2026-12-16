// Makes the pictures of the README from the demo (everything in them is invented).
// Usage: npm run docs:images      (needs a Chromium: npx playwright-core install chromium)
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { makeApng } from './apng.mjs';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'docs', 'images');
const home = mkdtempSync(path.join(tmpdir(), 'atalaya-shots-'));

async function demo() {
  const child = spawn(process.execPath, [path.join(root, 'src', 'cli.ts'), '--demo', '--no-open', '--port', '0'], { env: { ...process.env, HOME: home }, stdio: ['ignore', 'pipe', 'inherit'] });
  const url = await new Promise((resolve) => {
    let text = '';
    child.stdout.on('data', (chunk) => {
      text += chunk;
      const match = /(http:\/\/\S+#k=\S+)/.exec(text);
      if (match) resolve(match[1]);
    });
  });
  return { url, stop: () => child.kill() };
}

// PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, when set, is the Chromium to use (as in the browser tests).
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
const browser = await chromium.launch(executablePath ? { executablePath } : {});
async function page(options, body) {
  const server = await demo(); // the start link works once: one server per picture
  const context = await browser.newContext({ reducedMotion: 'reduce', deviceScaleFactor: 1, ...options });
  const tab = await context.newPage();
  await tab.goto(server.url);
  await tab.waitForSelector('.card');
  await tab.waitForTimeout(600);
  try {
    await body(tab);
  } finally {
    await context.close();
    server.stop();
  }
}

/** A caption over the page (set through the CSSOM: the page's policy forbids style attributes and HTML strings). */
async function caption(tab, words, step) {
  await tab.evaluate(([text, n]) => {
    document.getElementById('shot-caption')?.remove();
    const box = document.createElement('div');
    box.id = 'shot-caption';
    const set = (k, v) => box.style.setProperty(k, v);
    set('position', 'fixed');
    set('left', '24px');
    set('bottom', '16px');
    set('z-index', '99');
    set('background', '#0e131a');
    set('color', '#fff');
    set('padding', '12px 18px');
    set('border-radius', '14px');
    set('font', '600 18px/1.3 system-ui, sans-serif');
    set('box-shadow', '0 8px 28px rgb(0 0 0 / 0.35)');
    const num = document.createElement('span');
    num.textContent = `${n}  `;
    num.style.setProperty('color', '#7fb0ff');
    box.append(num, document.createTextNode(text));
    document.body.append(box);
  }, [words, step]);
}

/** The short animation at the top of the README: a terminal asks for permission and is answered from its card. */
async function answerAnimation(tab) {
  const clip = { x: 0, y: 0, width: 1100, height: 700 };
  const frames = [];
  const grab = async (ms) => frames.push({ png: await tab.screenshot({ clip, type: 'png' }), ms });
  const allow = tab.locator('[data-k="allow-de00000000000001"]');
  await allow.evaluate((b) => b.scrollIntoView({ block: 'center' }));
  await tab.waitForTimeout(300);
  await caption(tab, 'A terminal is waiting: it wants to run a command', '1');
  await grab(3200);
  await allow.hover();
  await caption(tab, 'You answer right on its card', '2');
  await grab(2400);
  await allow.click();
  await tab.waitForSelector('#notice:not([hidden])');
  await tab.locator('.sent').first().evaluate((n) => n.scrollIntoView({ block: 'center' }));
  await tab.waitForTimeout(300);
  await caption(tab, 'The first answer wins. (In the demo nothing is sent.)', '3');
  await grab(4000);
  writeFileSync(path.join(out, 'atalaya-answer.png'), makeApng(frames));
}

// The offers live behind the Compare button: open it and pick one (the design comparison, finished, by default).
const compare = async (tab, id = '20261213-091000-d35a10') => {
  await tab.click('#compare-btn');
  await tab.waitForSelector('[data-k="cmp-pick"]');
  await tab.selectOption('[data-k="cmp-pick"]', id);
  await tab.waitForSelector('.col, .offer');
  await tab.waitForTimeout(900);
};

try {
  const desktop = { viewport: { width: 1440, height: 900 } };
  await page({ ...desktop, colorScheme: 'light' }, (tab) => tab.screenshot({ path: path.join(out, 'atalaya-light.png'), fullPage: true }));
  await page({ ...desktop, colorScheme: 'dark' }, (tab) => tab.screenshot({ path: path.join(out, 'atalaya-dark.png'), fullPage: true }));
  await page({ viewport: { width: 390, height: 844 }, colorScheme: 'light', isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, (tab) => tab.screenshot({ path: path.join(out, 'atalaya-phone.png') }));
  await page({ viewport: { width: 1100, height: 700 }, colorScheme: 'light' }, answerAnimation);
  await page({ ...desktop, colorScheme: 'light' }, async (tab) => {
    await compare(tab);
    await tab.screenshot({ path: path.join(out, 'atalaya-compare.png'), fullPage: true });
  });
  await page({ ...desktop, colorScheme: 'light' }, async (tab) => {
    await compare(tab, '20261215-101500-a1b2c3');
    await tab.click('[data-k^="offer-compare-"]');
    await tab.waitForSelector('#compare-dialog[open]');
    await tab.screenshot({ path: path.join(out, 'atalaya-confirm.png') });
  });
  await page({ viewport: { width: 390, height: 844 }, colorScheme: 'dark', isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, async (tab) => {
    await compare(tab);
    await tab.evaluate(() => document.querySelector('.cols')?.scrollIntoView());
    await tab.evaluate(() => window.scrollBy(0, -70));
    await tab.waitForTimeout(300);
    await tab.screenshot({ path: path.join(out, 'atalaya-compare-phone.png') });
  });
} finally {
  await browser.close();
  rmSync(home, { recursive: true, force: true });
}
