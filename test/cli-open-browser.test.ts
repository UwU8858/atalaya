// The start key must never travel as an argument of the program that opens the browser: any user of the machine
// can read the arguments of every process (`ps`). It goes in a private file that redirects to the link instead.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { openBrowser, type LaunchedBrowser } from '../src/util/open-browser.ts';

const KEY = 'K3y-0nly-1n-4-pr1vat3-f1l3_abcdefghijklmnopqrstuvw';
const URL_WITH_KEY = `http://localhost:4377/#k=${KEY}`;

function launch(platform: NodeJS.Platform, env: Record<string, string> = {}): { calls: { command: string; args: string[] }[]; opened: LaunchedBrowser } {
  const calls: { command: string; args: string[] }[] = [];
  const opened = openBrowser(URL_WITH_KEY, {
    platform,
    env,
    run: (command, args) => {
      calls.push({ command, args });
    },
  });
  return { calls, opened };
}

describe('opening the browser', () => {
  for (const [platform, env, command] of [['linux', {}, 'xdg-open'], ['darwin', {}, 'open'], ['linux', { WSL_DISTRO_NAME: 'Ubuntu' }, 'wslview']] as const) {
    it(`${command}: the key is in none of the arguments, and the argument is a private file with the redirect`, () => {
      const { calls, opened } = launch(platform, env);
      try {
        assert.equal(calls.length, 1);
        assert.equal(calls[0]?.command, command);
        const args = calls.flatMap((c) => c.args);
        assert.ok(!args.join(' ').includes(KEY), 'the key must not be in the command line');
        assert.ok(!args.join(' ').includes('#k='));
        assert.equal(args.length, 1);
        const file = args[0] ?? '';
        assert.ok(path.isAbsolute(file));
        assert.equal(statSync(file).mode & 0o777, 0o600, 'the file is for its owner only');
        assert.equal(statSync(path.dirname(file)).mode & 0o777, 0o700, 'and so is its folder');
        const html = readFileSync(file, 'utf8');
        assert.ok(html.includes(`url=${URL_WITH_KEY}`), 'meta refresh to the link');
        assert.ok(html.includes(`location.replace(${JSON.stringify(URL_WITH_KEY)})`), 'and the same by script');
      } finally {
        opened.cleanup();
      }
    });
  }

  it('cleanup removes the file and its folder', () => {
    const { calls, opened } = launch('linux');
    const file = calls[0]?.args[0] ?? '';
    assert.ok(existsSync(file));
    opened.cleanup();
    assert.ok(!existsSync(file));
    assert.ok(!existsSync(path.dirname(file)));
    opened.cleanup();
  });

  it('a link that could break out of the page is refused (nothing is written, nothing is opened)', () => {
    const calls: unknown[] = [];
    const opened = openBrowser('http://localhost:1/#k="><script>alert(1)</script>', { platform: 'linux', env: {}, run: () => calls.push(1) });
    assert.equal(calls.length, 0);
    opened.cleanup();
  });
});
