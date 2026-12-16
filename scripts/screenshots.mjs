// Makes the pictures of the README from the demo (everything in them is invented).
// Usage: npm run docs:images      (needs a Chromium: npx playwright-core install chromium)
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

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

const browser = await chromium.launch();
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
const compare = async (tab, pick) => {
  await tab.click('#compare-btn');
  await tab.waitForSelector('.col');
  if (pick) {
    await tab.selectOption('[data-k="cmp-pick"]', { index: pick });
    await tab.waitForTimeout(900);
  }
};

try {
  const desktop = { viewport: { width: 1440, height: 900 } };
  await page({ ...desktop, colorScheme: 'light' }, (tab) => tab.screenshot({ path: path.join(out, 'atalaya-light.png'), fullPage: true }));
  await page({ ...desktop, colorScheme: 'dark' }, (tab) => tab.screenshot({ path: path.join(out, 'atalaya-dark.png'), fullPage: true }));
  await page({ viewport: { width: 390, height: 844 }, colorScheme: 'light', isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, (tab) => tab.screenshot({ path: path.join(out, 'atalaya-phone.png') }));
  await page({ ...desktop, colorScheme: 'light' }, async (tab) => {
    await compare(tab, 0);
    await tab.screenshot({ path: path.join(out, 'atalaya-compare.png'), fullPage: true });
  });
  await page({ ...desktop, colorScheme: 'light' }, async (tab) => {
    await tab.click('[data-k^="offer-compare-"]');
    await tab.waitForSelector('#compare-dialog[open]');
    await tab.screenshot({ path: path.join(out, 'atalaya-confirm.png') });
  });
  await page({ viewport: { width: 390, height: 844 }, colorScheme: 'dark', isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, async (tab) => {
    await compare(tab, 0);
    await tab.evaluate(() => document.querySelector('.cols')?.scrollIntoView());
    await tab.evaluate(() => window.scrollBy(0, -70));
    await tab.waitForTimeout(300);
    await tab.screenshot({ path: path.join(out, 'atalaya-compare-phone.png') });
  });
} finally {
  await browser.close();
  rmSync(home, { recursive: true, force: true });
}
