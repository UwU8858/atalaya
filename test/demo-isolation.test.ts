// The demo must never touch real data or run a real plugin, whatever the environment or options say.
// Seen in the first outside review: with CT_JOURNAL_DIR (or --ct-dir) set, `--demo` read real data and "Run and spend"
// ran the real plugin while the page said "Demo: nothing is sent".
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { parseArgs } from '../src/cli.ts';
import { startServer, type RunningServer } from '../src/server/listen.ts';
import { makeData, offerRecord } from './helpers/compare.ts';
import { tempDir } from './helpers/hooks.ts';
import { login, pageHeaders, raw } from './helpers/http.ts';

// Runs the source, not dist/ (which may be stale)
const root = path.resolve(import.meta.dirname, '..');
const open: RunningServer[] = [];
afterEach(async () => {
  for (const server of open.splice(0)) await server.close();
});

const CANARY = 'CANARY-REAL-TASK';
const REAL_ID = '20261201-120000-aaaaaa';

/** A "plugin" whose offer.py leaves a marker file when it is run: if the marker appears, real code ran. */
function fakePlugin(): { dir: string; marker: string } {
  const dir = tempDir('plugin');
  const marker = path.join(tempDir('marker'), 'ran');
  mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  const script = path.join(dir, 'scripts', 'offer.py');
  writeFileSync(script, `#!/bin/sh\necho ran > "${marker}"\n`);
  chmodSync(script, 0o755);
  return { dir, marker };
}

/** A decoy "real" plugin installed the way Claude Code installs it (marketplace and all) in a fake home, and a decoy `claude`. Both leave a marker if they run. */
function decoyInstall(): { home: string; marker: string; claudeBin: string } {
  const home = tempDir('home');
  const marker = path.join(tempDir('marker'), 'ran');
  const install = path.join(home, '.claude', 'plugins', 'cache', 'critical-thinking-claude', 'critical-thinking', '0.4.0');
  mkdirSync(path.join(install, 'scripts'), { recursive: true });
  for (const name of ['offer.py', 'run.py']) {
    writeFileSync(path.join(install, 'scripts', name), `#!/bin/sh\necho plugin > "${marker}"\n`);
    chmodSync(path.join(install, 'scripts', name), 0o755);
  }
  writeFileSync(path.join(home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'critical-thinking@critical-thinking-claude': [{ installPath: install }] } }));
  writeFileSync(path.join(home, '.claude', 'plugins', 'known_marketplaces.json'), JSON.stringify({ 'critical-thinking-claude': { source: { source: 'github', repo: 'UwU8858/critical-thinking-claude' } } }));
  const claudeBin = path.join(tempDir('bin'), 'claude');
  writeFileSync(claudeBin, `#!/bin/sh\necho claude > "${marker}"\n`);
  chmodSync(claudeBin, 0o755);
  return { home, marker, claudeBin };
}

describe('the demo ignores real data and the real plugin', () => {
  it('a real plugin installed in HOME and a decoy CT_CLAUDE_BIN: the demo pretends and nothing of them runs', async () => {
    const decoy = decoyInstall();
    const server = await startServer({ port: 0, version: '0.0.0-test', demo: true, home: decoy.home, compare: { claudeBin: decoy.claudeBin, pollMs: 50 } });
    open.push(server);
    const auth = await login(server);
    const headers = { Host: `localhost:${String(server.port)}`, 'Sec-Fetch-Site': 'same-origin', Cookie: auth.cookie, 'X-Atalaya-CSRF': auth.csrf };
    const summary = JSON.parse((await raw({ port: server.port, path: '/api/compare', headers })).text) as { offers: { id: string; status: string }[] };
    const pending = summary.offers.filter((o) => o.status === 'pending');
    assert.ok(pending.length >= 1);
    for (const offer of pending) {
      await raw({ port: server.port, method: 'POST', path: `/api/compare/${offer.id}/run`, headers: pageHeaders(server, { Cookie: auth.cookie, 'X-Atalaya-CSRF': auth.csrf }), body: JSON.stringify({ confirm: true }) });
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(existsSync(decoy.marker), false, 'the decoy plugin or the decoy claude ran in demo mode');
  });

  it('startServer in demo mode: data folder and plugin options change nothing and nothing real runs', async () => {
    const plugin = fakePlugin();
    const data = makeData({ offers: [offerRecord(REAL_ID, 'pending', { task: CANARY })] });
    const server = await startServer({ port: 0, version: '0.0.0-test', demo: true, home: tempDir('home'), compare: { dataDir: data.dir, ctDir: plugin.dir, pollMs: 50 } });
    open.push(server);
    const auth = await login(server);
    const headers = { Host: `localhost:${String(server.port)}`, 'Sec-Fetch-Site': 'same-origin', Cookie: auth.cookie, 'X-Atalaya-CSRF': auth.csrf };
    const summary = await raw({ port: server.port, path: '/api/compare', headers });
    assert.equal(summary.status, 200);
    assert.ok(!summary.text.includes(CANARY), 'the real data folder was read');
    const pending = (JSON.parse(summary.text) as { offers: { id: string; status: string }[] }).offers.find((o) => o.status === 'pending');
    assert.ok(pending, 'the demo has an offer waiting for a yes');
    const run = await raw({
      port: server.port,
      method: 'POST',
      path: `/api/compare/${pending.id}/run`,
      headers: pageHeaders(server, { Cookie: auth.cookie, 'X-Atalaya-CSRF': auth.csrf }),
      body: JSON.stringify({ confirm: true }),
    });
    assert.ok(run.status === 202 || run.status === 409, run.text);
    const attempt = await raw({
      port: server.port,
      method: 'POST',
      path: `/api/compare/${REAL_ID}/run`,
      headers: pageHeaders(server, { Cookie: auth.cookie, 'X-Atalaya-CSRF': auth.csrf }),
      body: JSON.stringify({ confirm: true }),
    });
    assert.notEqual(attempt.status, 202, 'the real offer id is not known to the demo');
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(existsSync(plugin.marker), false, 'the real plugin ran in demo mode');
  });

  it('the command refuses --ct-dir together with --demo', () => {
    const result = parseArgs(['--demo', '--ct-dir', '/some/plugin']);
    assert.ok('error' in result);
    assert.match(result.error, /--ct-dir/);
    assert.match(result.error, /--demo/);
  });

  it('the command in demo mode ignores CT_JOURNAL_DIR (end to end)', async () => {
    const data = makeData({ offers: [offerRecord(REAL_ID, 'pending', { task: CANARY })] });
    const env = { ...process.env, HOME: tempDir('home'), CT_JOURNAL_DIR: data.dir };
    const child = spawn(process.execPath, [path.join(root, 'src', 'cli.ts'), '--demo', '--no-open', '--port', '0'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    try {
      const url = await new Promise<string>((resolve, reject) => {
        let out = '';
        child.stdout.on('data', (d: Buffer) => {
          out += d.toString();
          const m = /http:\/\/[^\s]+#k=\S+/.exec(out);
          if (m !== null) resolve(m[0]);
        });
        child.on('exit', (c) => {
          reject(new Error(`atalaya exited with ${String(c)}`));
        });
      });
      const parsed = new URL(url);
      const key = parsed.hash.slice('#k='.length);
      const port = Number(parsed.port);
      const host = `localhost:${String(port)}`;
      const base = { Host: host, Origin: `http://${host}`, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' };
      const session = await raw({ port, method: 'POST', path: '/api/session', headers: base, body: JSON.stringify({ key }) });
      assert.equal(session.status, 200, session.text);
      const cookie = (session.headers['set-cookie']?.[0] ?? '').split(';')[0] ?? '';
      const summary = await raw({ port, path: '/api/compare', headers: { Host: host, 'Sec-Fetch-Site': 'same-origin', Cookie: cookie, 'X-Atalaya-CSRF': (JSON.parse(session.text) as { csrf: string }).csrf } });
      assert.equal(summary.status, 200);
      assert.ok(!summary.text.includes(CANARY), 'CT_JOURNAL_DIR was read in demo mode');
    } finally {
      child.kill();
    }
  });
});
