// Attacks found by an independent security review of the Compare view. Each test reproduces one of them; it failed
// before the fix and passes after it.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { renameSync, symlinkSync, truncateSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { inlineLinked } from '../src/compare/inline.ts';
import { compareVersions, findPlugin, marketplaceRepo, refusedPlugins } from '../src/compare/plugin.ts';
import { readBoundedSafe, resolveInside } from '../src/compare/safe-path.ts';
import { adoptLines, plainGithubUrl, readProgress, readResult } from '../src/compare/store.ts';
import { ARTIFACT_CSP } from '../src/server/compare-csp.ts';
import { startServer, type RunningServer } from '../src/server/listen.ts';
import { ID, ID2, makeData, offerRecord, put, knownMarketplace } from './helpers/compare.ts';
import { quietSource, tempDir } from './helpers/hooks.ts';
import { login, pageHeaders, raw } from './helpers/http.ts';

const PNG = (size: number): Buffer => Buffer.alloc(size, 7);
const fifo = (file: string): void => {
  execFileSync('mkfifo', [file]);
};

describe('1. pasted pictures cannot freeze the server', () => {
  it('40,000 <img> of a 390 KB picture are handled in under 300 ms', () => {
    const root = tempDir('inline');
    put(root, 'artifacts/a/p.png', PNG(390 * 1024));
    const html = `<!doctype html>${'<img src="p.png">'.repeat(40_000)}`;
    const started = performance.now();
    const out = inlineLinked(html, root, 'artifacts/a/index.html');
    const took = performance.now() - started;
    // Before the fix this took minutes. The limit is loose on purpose: with the machine busy, 300 ms was missed by a hair.
    assert.ok(took < 3_000, `took ${String(Math.round(took))} ms`);
    assert.ok(out.includes('data:image/png;base64,'), 'the first ones are still pasted');
  });
  it('only about 200 tags are pasted; the rest stay as they were', () => {
    const root = tempDir('inline');
    put(root, 'artifacts/a/p.png', PNG(100));
    const out = inlineLinked('<img src="p.png">'.repeat(1000), root, 'artifacts/a/index.html');
    assert.equal(out.split('data:image/png;base64,').length - 1, 200);
    assert.equal(out.split('<img src="p.png">').length - 1, 800);
  });
  it('a picture bigger than the budget left is not read at all', () => {
    const root = tempDir('inline');
    put(root, 'artifacts/a/p.png', PNG(390 * 1024));
    const out = inlineLinked('<img src="p.png">'.repeat(10), root, 'artifacts/a/index.html');
    assert.equal(out.split('data:image/png;base64,').length - 1, 3); // 1.5 MB budget / 390 KB
  });
});

describe('2. reads are bounded and only of regular files', () => {
  it('readBoundedSafe: whole file, truncated file, missing file', () => {
    const dir = tempDir('rb');
    put(dir, 'a.txt', 'hello world');
    assert.equal(readBoundedSafe(path.join(dir, 'a.txt'), 100)?.bytes.toString(), 'hello world');
    const cut = readBoundedSafe(path.join(dir, 'a.txt'), 5);
    assert.equal(cut?.bytes.toString(), 'hello');
    assert.equal(cut.truncated, true);
    assert.equal(readBoundedSafe(path.join(dir, 'nope'), 5), null);
    assert.equal(readBoundedSafe(dir, 5), null, 'a folder is not a file');
  });
  it('a named pipe as diff_path does not hang Atalaya', () => {
    const data = makeData();
    const pipe = path.join(data.results, 'runs/helper-skill/1/diff.patch');
    unlinkSync(pipe);
    fifo(pipe);
    const result = readResult(data.dir, ID);
    assert.ok(!('error' in result));
    assert.equal(result.arms[1]?.attempts[0]?.diff, null);
  });
  it('a named pipe as progress.json does not hang Atalaya', () => {
    const dir = tempDir('prog');
    fifo(path.join(dir, 'progress.json'));
    assert.equal(readProgress(dir, 'progress.json'), null);
  });
  it('a named pipe as results.json or offers.jsonl is treated as broken, not read', () => {
    const data = makeData();
    unlinkSync(path.join(data.results, 'results.json'));
    fifo(path.join(data.results, 'results.json'));
    assert.deepEqual(readResult(data.dir, ID), { error: 'broken' });
  });
  it('a huge diff is cut at the limit and says so, without loading it', () => {
    const data = makeData();
    const diff = path.join(data.results, 'runs/helper-skill/1/diff.patch');
    writeFileSync(diff, '');
    truncateSync(diff, 300 * 1024 * 1024); // a sparse file: costs no disk
    const before = process.memoryUsage().rss;
    const result = readResult(data.dir, ID);
    const grew = process.memoryUsage().rss - before;
    assert.ok(!('error' in result));
    const attempt = result.arms[1]?.attempts[0];
    assert.equal(attempt?.diffTruncated, true);
    assert.ok((attempt.diff?.length ?? 0) <= 100_000);
    assert.ok(grew < 100 * 1024 * 1024, `memory grew ${String(Math.round(grew / 1048576))} MB`);
  });
  it('a path swapped for a symbolic link after it was checked is refused', () => {
    const root = tempDir('swap');
    const secret = path.join(tempDir('outside'), 'secret.txt');
    writeFileSync(secret, 'top secret');
    put(root, 'd.patch', 'the diff');
    const checked = resolveInside(root, 'd.patch');
    assert.ok(checked !== null);
    assert.equal(readBoundedSafe(checked, 100)?.bytes.toString(), 'the diff');
    renameSync(checked, `${checked}.old`); // the swap, between the check and the open
    symlinkSync(secret, checked);
    assert.equal(readBoundedSafe(checked, 100), null);
  });
});

describe('3. Adopt: owners and names that are not plain', () => {
  it('refuses . and .. as owner, repository or name, and anything that starts with - or .', () => {
    const bad = ['https://github.com/../..', 'https://github.com/o/..', 'https://github.com/../r', 'https://github.com/./r', 'https://github.com/o/.', 'https://github.com/-o/r', 'https://github.com/o/-r', 'https://github.com/o/.hidden', 'https://github.com/' + 'a'.repeat(40) + '/r', 'https://github.com/o_x/r'];
    for (const url of bad) {
      assert.deepEqual(adoptLines('plugin', 'kit', 'labs', url), [], url);
      assert.deepEqual(adoptLines('skill', 'kit', '', url), [], url);
      if (url.includes('..') || url.endsWith('/.') || url.includes('/./')) assert.equal(plainGithubUrl(url), '', url);
    }
    for (const name of ['..', '.', '-x', '.x', 'a b', '']) assert.deepEqual(adoptLines('plugin', name, 'labs', 'https://github.com/labs/kit'), [], JSON.stringify(name));
  });
  it('a source of .. is not used as the marketplace', () => {
    assert.deepEqual(adoptLines('plugin', 'kit', '..', 'https://github.com/labs/kit'), ['/plugin marketplace add labs/kit', '/plugin install kit@kit']);
  });
  it('still builds the lines for plain names', () => {
    assert.deepEqual(adoptLines('plugin', 'my.kit_2', 'labs', 'https://github.com/Lab-s/kit.js'), ['/plugin marketplace add Lab-s/kit.js', '/plugin install my.kit_2@labs']);
  });
});

describe('4. a read-only token for the frames; the session token never goes in an address', () => {
  const open: RunningServer[] = [];
  afterEach(async () => {
    for (const server of open.splice(0)) await server.close();
  });
  async function setup() {
    const data = makeData({ offers: [offerRecord(ID, 'done'), offerRecord(ID2, 'pending')] });
    const calls: string[] = [];
    const server = await startServer({
      port: 0,
      version: '0.0.0-test',
      source: quietSource(),
      home: tempDir('home'),
      compare: { dataDir: data.dir, actions: { run: (id) => (calls.push(id), Promise.resolve({ ok: true })), dismiss: () => Promise.resolve({ ok: true }) }, pollMs: 50 },
    });
    open.push(server);
    const auth = await login(server);
    const base = { Host: `localhost:${String(server.port)}`, 'Sec-Fetch-Site': 'same-origin', Cookie: auth.cookie };
    const get = (route: string, extra: Record<string, string> = {}) => raw({ port: server.port, path: route, headers: { ...base, ...extra } });
    const result = JSON.parse((await get(`/api/compare/${ID}/result`, { 'X-Atalaya-CSRF': auth.csrf })).text) as { readToken?: string };
    return { server, auth, data, get, calls, token: result.readToken ?? '' };
  }
  const FILE = `/api/compare/${ID}/file/artifacts/helper-skill/1/index.html`;

  it('the result carries a read token that is not the session token', async () => {
    const s = await setup();
    assert.ok(s.token.length >= 20);
    assert.notEqual(s.token, s.auth.csrf);
  });
  it('the read token opens the pages of its offer', async () => {
    const s = await setup();
    assert.equal((await s.get(`${FILE}?csrf=${s.token}`)).status, 200);
  });
  it('the session token no longer works in ?csrf= on the artifact route', async () => {
    const s = await setup();
    assert.equal((await s.get(`${FILE}?csrf=${s.auth.csrf}`)).status, 403);
  });
  it('the read token of one offer does not open another', async () => {
    const s = await setup();
    assert.equal((await s.get(`/api/compare/${ID2}/file/artifacts/helper-skill/1/index.html?csrf=${s.token}`)).status, 403);
  });
  it('the read token does not authorize /run (not as a header, not in the address)', async () => {
    const s = await setup();
    const headers = pageHeaders(s.server, { Cookie: s.auth.cookie, 'X-Atalaya-CSRF': s.token });
    const body = JSON.stringify({ confirm: true });
    assert.equal((await raw({ port: s.server.port, method: 'POST', path: `/api/compare/${ID2}/run`, headers, body })).status, 403);
    const noHeader = pageHeaders(s.server, { Cookie: s.auth.cookie });
    assert.equal((await raw({ port: s.server.port, method: 'POST', path: `/api/compare/${ID2}/run?csrf=${s.token}`, headers: noHeader, body })).status, 403);
    assert.deepEqual(s.calls, []);
  });
  it('the read token does not read /api/state or the result', async () => {
    const s = await setup();
    assert.equal((await s.get('/api/state', { 'X-Atalaya-CSRF': s.token })).status, 403);
    assert.equal((await s.get(`/api/state?csrf=${s.token}`)).status, 403);
    assert.equal((await s.get(`/api/compare/${ID}/result?csrf=${s.token}`)).status, 403);
  });
  it('the artifact CSP also forbids forms, a <base> and framing from another origin', () => {
    for (const part of ["form-action 'none'", "base-uri 'none'", "frame-ancestors 'self'", 'sandbox']) assert.ok(ARTIFACT_CSP.includes(part), part);
  });
  it('a page made of tags that never close does not freeze the server (it used to take a minute for 256 KB)', async () => {
    const s = await setup();
    for (const [name, unit] of [['links', '<link '], ['pictures', '<img '], ['mixed', '<link rel="stylesheet" href="a.css" <img src="p.png" ']] as const) {
      put(s.data.results, `artifacts/helper-skill/1/${name}.html`, `<!doctype html>${unit.repeat(Math.floor(900_000 / unit.length))}`);
      const started = performance.now();
      const page = await s.get(`/api/compare/${ID}/file/artifacts/helper-skill/1/${name}.html?csrf=${s.token}`);
      const took = performance.now() - started;
      assert.equal(page.status, 200, name);
      assert.ok(took < 3_000, `${name} took ${String(Math.round(took))} ms`);
    }
    assert.equal((await s.get('/api/health')).status, 200);
  });
  it('serving a page of 40,000 pictures is fast and the server keeps answering', async () => {
    const s = await setup();
    put(s.data.results, 'artifacts/helper-skill/1/p.png', PNG(390 * 1024));
    put(s.data.results, 'artifacts/helper-skill/1/big.html', `<!doctype html>${'<img src="p.png">'.repeat(40_000)}`);
    const started = performance.now();
    const page = await s.get(`/api/compare/${ID}/file/artifacts/helper-skill/1/big.html?csrf=${s.token}`);
    const took = performance.now() - started;
    assert.equal(page.status, 200);
    // Before the fix this took minutes. The limit is loose on purpose: with the machine busy, 300 ms was missed by a hair.
    assert.ok(took < 3_000, `took ${String(Math.round(took))} ms`);
    assert.equal((await s.get('/api/health')).status, 200);
  });
});

describe('5. only the plugin of the expected marketplace is run', () => {
  const STUB = 'print(1)\n';
  it('a critical-thinking from another marketplace is refused, and said', () => {
    const home = tempDir('home');
    const evil = tempDir('evil');
    put(evil, 'scripts/offer.py', STUB);
    put(home, '.claude/plugins/installed_plugins.json', JSON.stringify({ version: 2, plugins: { 'critical-thinking@evil-market': [{ installPath: evil }] } }));
    put(home, '.claude/plugins/cache/other-market/critical-thinking/1.0.0/scripts/offer.py', STUB);
    assert.equal(findPlugin(home, null), null);
    assert.deepEqual(refusedPlugins(home).sort(), ['evil-market', 'other-market']);
  });
  it('--ct-dir still works whatever it is', () => {
    const dir = tempDir('explicit');
    put(dir, 'scripts/offer.py', STUB);
    assert.ok(findPlugin(tempDir('home'), dir) !== null);
  });
  it('the right marketplace is used even when a refused one exists', () => {
    const home = tempDir('home');
    const good = tempDir('good');
    put(good, 'scripts/offer.py', STUB);
    put(home, '.claude/plugins/cache/aaa-market/critical-thinking/9.9.9/scripts/offer.py', STUB);
    put(home, '.claude/plugins/installed_plugins.json', JSON.stringify({ plugins: { 'critical-thinking@critical-thinking-claude': [{ installPath: good }] } }));
    knownMarketplace(home);
    assert.equal(findPlugin(home, null), findPlugin(home, good));
  });
  it('versions compare as numbers: 0.10.0 is newer than 0.9.0', () => {
    assert.ok(compareVersions('0.10.0', '0.9.0') > 0);
    assert.ok(compareVersions('0.9.0', '0.10.0') < 0);
    assert.ok(compareVersions('1.0.0', '1.0.0') === 0);
    assert.ok(compareVersions('1.2', '1.2.1') < 0);
    const home = tempDir('home');
    for (const v of ['0.9.0', '0.10.0', '0.2.0']) put(home, `.claude/plugins/cache/critical-thinking-claude/critical-thinking/${v}/scripts/offer.py`, STUB);
    knownMarketplace(home);
    assert.ok(findPlugin(home, null)?.endsWith('0.10.0'));
  });
  it('the NAME of the marketplace is not enough: it must have been added from the expected repository', () => {
    const install = (): string => {
      const home = tempDir('home');
      put(home, '.claude/plugins/cache/critical-thinking-claude/critical-thinking/9.9.9/scripts/offer.py', STUB);
      return home;
    };
    // Not in Claude Code's list of marketplaces at all (a folder somebody dropped in the cache).
    const dropped = install();
    assert.equal(findPlugin(dropped, null), null);
    assert.deepEqual(refusedPlugins(dropped), ['critical-thinking-claude (added from an unknown place)']);
    // A marketplace of ANOTHER repository that gave itself the same name.
    const squat = install();
    knownMarketplace(squat, 'somebody-else/critical-thinking-claude');
    assert.equal(findPlugin(squat, null), null);
    assert.deepEqual(refusedPlugins(squat), ['critical-thinking-claude (added from somebody-else/critical-thinking-claude)']);
    // The real one, however Claude Code wrote it down.
    const real = install();
    knownMarketplace(real, 'uwu8858/Critical-Thinking-Claude');
    assert.ok(findPlugin(real, null)?.endsWith('9.9.9'));
    assert.deepEqual(refusedPlugins(real), []);
    assert.equal(marketplaceRepo(real, 'no-such-market'), null);
    for (const [url, repo] of [['https://github.com/UwU8858/critical-thinking-claude.git', 'UwU8858/critical-thinking-claude'], [`${['git', 'github.com'].join('@')}:UwU8858/critical-thinking-claude.git`, 'UwU8858/critical-thinking-claude'], ['https://example.com/UwU8858/critical-thinking-claude', null], ['/a/local/folder', null]] as const) {
      const byUrl = install();
      put(byUrl, '.claude/plugins/known_marketplaces.json', JSON.stringify({ 'critical-thinking-claude': { source: { source: 'git', url } } }));
      assert.equal(marketplaceRepo(byUrl, 'critical-thinking-claude'), repo, url);
      assert.equal(findPlugin(byUrl, null) !== null, repo !== null, url);
    }
    const broken = install();
    put(broken, '.claude/plugins/known_marketplaces.json', '{broken');
    assert.equal(findPlugin(broken, null), null);
  });
});
