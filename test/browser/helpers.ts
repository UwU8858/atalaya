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

export interface OpenOptions {
  readonly width?: number;
  readonly height?: number;
  readonly dark?: boolean;
  readonly locale?: string;
  /** A phone: a finger instead of a mouse pointer (`pointer: coarse`). */
  readonly touch?: boolean;
  /** Keep the page's own motion (the tests turn it off by default). */
  readonly motion?: boolean;
  /** Replace the page's EventSource with one the test drives: `emit(page, 'wait', {...})`, `failStream(page)`. */
  readonly fakeEvents?: boolean;
  /** Change the first state the page loads (for example to say it is not the demo, so it really sends answers). */
  readonly patchState?: (state: Record<string, unknown>) => Record<string, unknown>;
}

/** What replaces EventSource in the page: instances are kept in window.__sources, and window.__emit(type, data) talks to all of them. */
const FAKE_EVENT_SOURCE = `(() => {
  const sources = [];
  class FakeEventSource {
    constructor(url) { this.url = url; this.readyState = 1; this.listeners = {}; sources.push(this); }
    addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
    close() { this.readyState = 2; }
  }
  FakeEventSource.CONNECTING = 0; FakeEventSource.OPEN = 1; FakeEventSource.CLOSED = 2;
  window.EventSource = FakeEventSource;
  window.__sources = sources;
  window.__emit = (type, data) => { for (const s of sources) for (const fn of s.listeners[type] ?? []) fn({ data: JSON.stringify(data) }); };
  window.__fail = (closed) => { const s = sources[sources.length - 1]; s.readyState = closed ? 2 : 0; for (const fn of s.listeners.error ?? []) fn({}); };
})();`;

/** Sends an event, as the server would, to a page opened with `fakeEvents`. */
export async function emit(page: Page, type: string, data: unknown): Promise<void> {
  await page.evaluate(([t, d]) => { (window as unknown as { __emit(t: string, d: unknown): void }).__emit(t as string, d); }, [type, data]);
}

/** The event stream of a page opened with `fakeEvents` breaks: still trying (`closed` false) or closed by the browser. */
export async function failStream(page: Page, closed = false): Promise<void> {
  await page.evaluate((c) => { (window as unknown as { __fail(c: boolean): void }).__fail(c); }, closed);
}

/** A page at the given size and colour scheme, already on the demo. Waits until the terminals are drawn. */
export async function open(browser: Browser, demo: Demo, options: OpenOptions = {}): Promise<Opened> {
  const context = await browser.newContext({
    viewport: { width: options.width ?? 1440, height: options.height ?? 900 },
    colorScheme: options.dark === true ? 'dark' : 'light',
    locale: options.locale ?? 'en-US',
    reducedMotion: options.motion === true ? 'no-preference' : 'reduce',
    ...(options.touch === true ? { hasTouch: true, isMobile: true } : {}),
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
  if (options.fakeEvents === true) await page.addInitScript(FAKE_EVENT_SOURCE);
  const patch = options.patchState;
  if (patch !== undefined) {
    await page.route('**/api/state', async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: patch((await response.json()) as Record<string, unknown>) });
    });
  }
  await page.goto(demo.url);
  await page.waitForSelector('.card');
  return { page, context, problems };
}

/** The page is wider than the window (something sticks out sideways). */
export function overflowsSideways(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
}
