// Test runner: node:test in an isolated environment.
//  - HOME and XDG_* point to a temporary folder, so nothing touches the real ~/.claude.
//  - Variables inherited from Claude Code (CLAUDE*, ANTHROPIC_*), the plugin's (CT_*) and tokens are removed.
//  - The temporary folder is removed at the end.
// Usage:
//   node scripts/run-tests.mjs [test files...]            the tests of test/*.test.ts
//   node scripts/run-tests.mjs --browser [test files...]  the browser tests of test/browser/*.test.ts, one at a time
//   node scripts/run-tests.mjs --coverage                 the first kind, with a coverage report and a minimum
//   node scripts/run-tests.mjs --web-coverage             the browser tests, and how much of web/ they ran (a minimum too)
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { summarize } from './web-coverage.mjs';

const root = path.resolve(import.meta.dirname, '..');
/** The coverage the tests must reach (lines, branches, functions), in percent. Raise it, never lower it. */
const MIN_COVERAGE = { lines: 90, branches: 80, functions: 90 };
/** The share of the page's scripts (web/) that the browser tests must run, in percent. Raise it, never lower it. */
const MIN_WEB_COVERAGE = 85;

const flags = process.argv.slice(2).filter((arg) => arg.startsWith('--'));
const files = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
const webCoverage = flags.includes('--web-coverage');
const browser = flags.includes('--browser') || webCoverage;
const coverage = flags.includes('--coverage');

// Browsers downloaded by Playwright live under the real home folder: keep pointing there.
const browsersPath = process.env.PLAYWRIGHT_BROWSERS_PATH ?? path.join(homedir(), process.platform === 'darwin' ? path.join('Library', 'Caches') : '.cache', 'ms-playwright');
const home = mkdtempSync(path.join(tmpdir(), 'atalaya-home-'));

const REMOVE = /^(?:CLAUDE|ANTHROPIC_|ATALAYA_|CT_|GH_|GITHUB_TOKEN$|SSH_AUTH_SOCK$|NODE_TEST_CONTEXT$)/;
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !REMOVE.test(name)));
Object.assign(env, {
  HOME: home,
  XDG_CONFIG_HOME: path.join(home, '.config'),
  XDG_STATE_HOME: path.join(home, '.local', 'state'),
  XDG_DATA_HOME: path.join(home, '.local', 'share'),
  PLAYWRIGHT_BROWSERS_PATH: browsersPath,
});

// A test that hangs fails on its own instead of holding the whole run (a browser test does more, and waits more).
const args = ['--test', `--test-timeout=${String(browser ? 300_000 : 120_000)}`];
if (browser) args.push('--test-concurrency=1');
if (coverage) {
  args.push('--experimental-test-coverage', `--test-coverage-lines=${String(MIN_COVERAGE.lines)}`, `--test-coverage-branches=${String(MIN_COVERAGE.branches)}`, `--test-coverage-functions=${String(MIN_COVERAGE.functions)}`, '--test-coverage-exclude=test/**', '--test-coverage-exclude=web/**', '--test-coverage-exclude=scripts/**', '--test-coverage-exclude=dist/**', '--test-coverage-exclude=bin/**');
}
args.push(...(files.length > 0 ? files : [browser ? 'test/browser/*.test.ts' : 'test/*.test.ts']));
const recorded = path.join(home, 'web-coverage.jsonl');
if (webCoverage) env.ATALAYA_WEB_COVERAGE = recorded;
const result = spawnSync(process.execPath, args, { cwd: root, env, stdio: 'inherit' });
const web = webCoverage && result.status === 0 ? summarize(recorded, MIN_WEB_COVERAGE) : 0;
rmSync(home, { recursive: true, force: true });
process.exit(result.status === 0 ? web : (result.status ?? 1));
