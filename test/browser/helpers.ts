// Shared by the browser tests: start `atalaya --demo` from the source, open it in a real Chromium (Playwright), and
// collect what went wrong in the page. One browser at a time (`npm run test:browser` runs the files one after another).
//
// The browser comes from Playwright's own download (`npx playwright-core install chromium`, which CI does). To use
// another folder of browsers, set PLAYWRIGHT_BROWSERS_PATH; to use one Chromium file, PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
// on a machine missing system libraries, LD_LIBRARY_PATH.
import { spawn } from 'node:child_process';
import { appendFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';

const root = path.resolve(import.meta.dirname, '..', '..');

export interface Demo {
  readonly url: string;
  stop(): Promise<void>;
}

/** A demo server on a free port. Its start link works once, so every test starts its own. */
export function startDemo(): Promise<Demo> {
  const home = mkdtempSync(path.join(tmpdir(), 'atalaya-test-browser-'));
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(root, 'src', 'cli.ts'), '--demo', '--no-open', '--port', '0'], { env: { ...process.env, HOME: home }, stdio: ['ignore', 'pipe', 'inherit'] });
    const stop = (): Promise<void> =>
      new Promise((done) => {
        const clean = (): void => {
          rmSync(home, { recursive: true, force: true });
          done();
        };
        if (child.exitCode !== null) {
          clean();
          return;
        }
        child.once('exit', clean);
        child.kill();
      });
    let out = '';
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString();
      const match = /(http:\/\/\S+#k=\S+)/.exec(out);
      if (match?.[1] !== undefined) resolve({ url: match[1], stop });
    });
    child.on('exit', (code) => {
      reject(new Error(`atalaya exited with ${String(code)} before it printed its link`));
    });
  });
}

/** Launch options from the environment: PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, when set, is the Chromium to run (instead of Playwright's own download). */
export function launchOptions(env: NodeJS.ProcessEnv = process.env): { executablePath?: string } {
  const executablePath = env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  return executablePath === undefined || executablePath === '' ? {} : { executablePath };
}

export async function launch(): Promise<Browser> {
  return chromium.launch(launchOptions());
}

export interface Opened {
  readonly page: Page;
  readonly context: BrowserContext;
  /** Console errors, uncaught errors and failed requests seen so far. */
  readonly problems: string[];
}

/** A page at the given size and colour scheme, already on the demo. Waits until the terminals are drawn. */
export async function open(browser: Browser, demo: Demo, options: { width?: number; height?: number; dark?: boolean; locale?: string } = {}): Promise<Opened> {
  const context = await browser.newContext({
    viewport: { width: options.width ?? 1440, height: options.height ?? 900 },
    colorScheme: options.dark === true ? 'dark' : 'light',
    locale: options.locale ?? 'en-US',
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`error: ${error.message}`));
  page.on('requestfailed', (request) => problems.push(`request failed: ${request.url()}`));
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${String(response.status())}: ${response.url()}`);
  });
  // With ATALAYA_WEB_COVERAGE=<file> (npm run test:web-coverage) the scripts of web/ that ran are recorded, one line per page.
  const coverageFile = process.env.ATALAYA_WEB_COVERAGE;
  if (coverageFile !== undefined && coverageFile !== '') {
    await page.coverage.startJSCoverage({ resetOnNavigation: false });
    const close = context.close.bind(context);
    context.close = async (options) => {
      try {
        const entries = await page.coverage.stopJSCoverage();
        appendFileSync(coverageFile, `${JSON.stringify(entries.filter((e) => e.url.includes('/web/') || /\.js(\?|$)/.test(e.url)).map((e) => ({ url: e.url, source: e.source ?? '', functions: e.functions })))}\n`);
      } catch {
        // the page was already closed by the test: nothing to record
      }
      await close(options);
    };
  }
  await page.goto(demo.url);
  await page.waitForSelector('.card');
  return { page, context, problems };
}

/** The page is wider than the window (something sticks out sideways). */
export function overflowsSideways(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
}
