// Test runner: node:test over test/**/*.test.ts in an isolated environment.
//  - HOME and XDG_* point to a temporary folder, so nothing touches the real ~/.claude.
//  - Variables inherited from Claude Code (CLAUDE*, ANTHROPIC_*) and tokens are removed.
// Usage: node scripts/run-tests.mjs [test files...]
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const home = mkdtempSync(path.join(tmpdir(), 'atalaya-home-'));

const REMOVE = /^(?:CLAUDE|ANTHROPIC_|ATALAYA_|GH_|GITHUB_TOKEN$|SSH_AUTH_SOCK$|NODE_TEST_CONTEXT$)/;
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !REMOVE.test(name)));
Object.assign(env, {
  HOME: home,
  XDG_CONFIG_HOME: path.join(home, '.config'),
  XDG_STATE_HOME: path.join(home, '.local', 'state'),
  XDG_DATA_HOME: path.join(home, '.local', 'share'),
});

const files = process.argv.slice(2);
const args = ['--test', ...(files.length > 0 ? files : ['test/**/*.test.ts'])];
const result = spawnSync(process.execPath, args, { cwd: root, env, stdio: 'inherit' });
rmSync(home, { recursive: true, force: true });
process.exit(result.status ?? 1);
