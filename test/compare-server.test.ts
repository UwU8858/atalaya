// The Compare routes against a real server: session, CSRF, the artifact route and its headers, the one action that
// spends money (one at a time, confirmed, validated), view-only, and a missing plugin.
import assert from 'node:assert/strict';
import { symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import type { PluginActions } from '../src/compare/service.ts';
import { startServer, type RunningServer } from '../src/server/listen.ts';
import { ARTIFACT_CSP } from '../src/server/compare-csp.ts';
import { ID, ID2, makeData, offerRecord, put, resultDoc, type Data } from './helpers/compare.ts';
import { quietSource, tempDir } from './helpers/hooks.ts';
import { login, pageHeaders, raw, type LoggedIn, type Reply } from './helpers/http.ts';

const open: RunningServer[] = [];
afterEach(async () => {
  for (const server of open.splice(0)) await server.close();
});

interface Calls {
  readonly runs: string[];
  readonly dismissed: string[];
}

interface Setup {
  readonly server: RunningServer;
  readonly auth: LoggedIn;
  readonly data: Data;
  readonly calls: Calls;
  release(): void;
}

async function setup(options: { data?: Data; actions?: PluginActions | null; viewOnly?: boolean; hold?: boolean } = {}): Promise<Setup> {
  const data = options.data ?? makeData({ offers: [offerRecord(ID, 'done'), offerRecord(ID2, 'pending')] });
  const calls: Calls = { runs: [], dismissed: [] };
  let release = (): void => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const actions: PluginActions | null =
    options.actions === undefined
      ? {
          run: async (id) => {
            calls.runs.push(id);
            if (options.hold === true) await gate;
            return { ok: true };
          },
          dismiss: (id) => {
            calls.dismissed.push(id);
            return Promise.resolve({ ok: true });
          },
        }
      : options.actions;
  const server = await startServer({
    port: 0,
    version: '0.0.0-test',
    source: quietSource(),
    home: tempDir('home'),
    compare: { dataDir: data.dir, actions, pollMs: 50 },
    ...(options.viewOnly === true ? { viewOnly: true } : {}),
  });
  open.push(server);
  return { server, auth: await login(server), data, calls, release };
}

const getHeaders = (s: Setup, extra: Record<string, string> = {}): Record<string, string> => ({
  Host: `localhost:${String(s.server.port)}`,
  'Sec-Fetch-Site': 'same-origin',
  Cookie: s.auth.cookie,
  'X-Atalaya-CSRF': s.auth.csrf,
  ...extra,
});
const get = (s: Setup, route: string, headers: Record<string, string> = getHeaders(s)): Promise<Reply> => raw({ port: s.server.port, path: route, headers });
const post = (s: Setup, route: string, body: unknown, extra: Record<string, string> = {}): Promise<Reply> =>
  raw({ port: s.server.port, method: 'POST', path: route, headers: pageHeaders(s.server, { Cookie: s.auth.cookie, 'X-Atalaya-CSRF': s.auth.csrf, ...extra }), body: JSON.stringify(body) });
const FILE = `/api/compare/${ID}/file/artifacts/helper-skill/1/index.html`;

describe('the artifact route needs the same session as everything else', () => {
  it('without a session cookie: 401, with nothing served', async () => {
    const s = await setup();
    const headers = getHeaders(s);
    delete headers.Cookie;
    const reply = await get(s, `${FILE}?csrf=${s.auth.csrf}`, headers);
    assert.equal(reply.status, 401);
    assert.ok(!reply.text.includes('helper-skill</p>'));
  });
  it('without the CSRF token, or with a wrong one: 403', async () => {
    const s = await setup();
    const headers = getHeaders(s);
    delete headers['X-Atalaya-CSRF'];
    assert.equal((await get(s, FILE, headers)).status, 403);
    assert.equal((await get(s, `${FILE}?csrf=wrong`, headers)).status, 403);
  });
  it('the read-only token in the query works for the artifact route (a frame cannot set headers) and only there', async () => {
    const s = await setup();
    const headers = getHeaders(s);
    delete headers['X-Atalaya-CSRF'];
    const { readToken } = JSON.parse((await get(s, `/api/compare/${ID}/result`)).text) as { readToken: string };
    assert.equal((await get(s, `${FILE}?csrf=${readToken}`, headers)).status, 200);
    assert.equal((await get(s, `${FILE}?csrf=${s.auth.csrf}`, headers)).status, 403, 'the session token is not accepted there');
    assert.equal((await get(s, `/api/compare?csrf=${s.auth.csrf}`, headers)).status, 403);
    assert.equal((await get(s, `/api/compare/${ID}/result?csrf=${s.auth.csrf}`, headers)).status, 403);
  });
  it('a request that comes from another site is refused', async () => {
    const s = await setup();
    assert.equal((await get(s, FILE, getHeaders(s, { 'Sec-Fetch-Site': 'cross-site' }))).status, 403);
    assert.equal((await get(s, FILE, getHeaders(s, { Origin: 'http://evil.example' }))).status, 403);
    assert.equal((await get(s, FILE, getHeaders(s, { Host: 'evil.example' }))).status, 421);
  });
});

describe('what the artifact route serves, and how', () => {
  it('serves the page with its own CSP, nosniff and a same-origin frame rule', async () => {
    const s = await setup();
    const reply = await get(s, FILE);
    assert.equal(reply.status, 200);
    assert.match(String(reply.headers['content-type']), /^text\/html/);
    assert.equal(reply.headers['content-security-policy'], ARTIFACT_CSP);
    assert.equal(ARTIFACT_CSP, "default-src 'none'; style-src 'unsafe-inline' 'self'; img-src 'self' data:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'; sandbox");
    assert.equal(reply.headers['x-content-type-options'], 'nosniff');
    assert.equal(reply.headers['x-frame-options'], 'SAMEORIGIN');
    assert.equal(reply.headers['cache-control'], 'no-store');
    assert.ok(reply.text.includes('helper-skill'));
  });
  it('the dashboard page itself may frame only its own origin', async () => {
    const s = await setup();
    const page = await raw({ port: s.server.port, path: '/', headers: { Host: `localhost:${String(s.server.port)}` } });
    assert.match(String(page.headers['content-security-policy']), /frame-src 'self'/);
    assert.equal(page.headers['x-frame-options'], 'DENY');
  });
  it('serves allowed types with the right type, and nothing else', async () => {
    const s = await setup();
    const root = s.data.results;
    const files: Record<string, string> = { 'a.css': 'text/css', 'a.svg': 'image/svg+xml', 'a.png': 'image/png', 'a.jpg': 'image/jpeg', 'a.webp': 'image/webp', 'a.gif': 'image/gif' };
    for (const [name, type] of Object.entries(files)) {
      put(root, `artifacts/x/${name}`, 'x');
      const reply = await get(s, `/api/compare/${ID}/file/artifacts/x/${name}`);
      assert.equal(reply.status, 200, name);
      assert.ok(String(reply.headers['content-type']).startsWith(type), name);
      assert.equal(reply.headers['content-security-policy'], ARTIFACT_CSP);
    }
    for (const name of ['a.js', 'a.json', 'a.py', 'a.ico', 'a.avif', 'a.txt', 'a.htm', 'a.exe', 'noext', 'a.html.txt', 'a.HTML.js']) {
      put(root, `artifacts/x/${name}`, 'x');
      assert.equal((await get(s, `/api/compare/${ID}/file/artifacts/x/${name}`)).status, 404, name);
    }
  });
  it('does not serve the results, the diffs or the trial, only artifacts/', async () => {
    const s = await setup();
    for (const rel of ['results.json', 'progress.json', 'runs/baseline/1/diff.patch', 'artifacts', 'artifacts/baseline']) assert.equal((await get(s, `/api/compare/${ID}/file/${rel}`)).status, 404, rel);
    assert.equal((await get(s, `/api/compare/${ID}/file/../../../trial.json`)).status, 400);
  });
  it('refuses parent parts, encodings and odd paths before any file is looked at', async () => {
    const s = await setup();
    const attacks = [
      'artifacts/../results.json',
      '../results.json',
      'artifacts/%2e%2e/results.json',
      'artifacts/..%2fresults.json',
      '%2e%2e/%2e%2e/etc/passwd',
      'artifacts/baseline/1/index.html%00.png',
      'artifacts//baseline/1/index.html',
      'artifacts/baseline/1/index.html;.png',
      'artifacts\\baseline\\1\\index.html',
    ];
    for (const attack of attacks) {
      const reply = await get(s, `/api/compare/${ID}/file/${attack}`);
      assert.ok([400, 404].includes(reply.status), `${attack} -> ${String(reply.status)}`);
      assert.ok(!reply.text.includes('TOP-SECRET'));
    }
    assert.equal((await get(s, `/api/compare/${ID}/file/artifacts/../results.json`)).status, 400);
    assert.equal((await get(s, `/api/compare/${ID}/file/artifacts/%2e%2e/results.json`)).status, 400);
  });
  it('does not follow a symbolic link, to a file or to a folder', async () => {
    const s = await setup();
    const outside = tempDir('outside');
    writeFileSync(path.join(outside, 'secret.html'), '<p>TOP-SECRET</p>');
    symlinkSync(path.join(outside, 'secret.html'), path.join(s.data.results, 'artifacts', 'leak.html'));
    symlinkSync(outside, path.join(s.data.results, 'artifacts', 'linked'));
    for (const rel of ['artifacts/leak.html', 'artifacts/linked/secret.html']) {
      const reply = await get(s, `/api/compare/${ID}/file/${rel}`);
      assert.equal(reply.status, 404, rel);
      assert.ok(!reply.text.includes('TOP-SECRET'));
    }
  });
  it('does not serve a file of an offer that has no results, an unknown offer or a bad id', async () => {
    const s = await setup();
    assert.equal((await get(s, `/api/compare/${ID2}/file/artifacts/x/index.html`)).status, 404);
    assert.equal((await get(s, `/api/compare/20261215-000000-ffffff/file/artifacts/x/index.html`)).status, 404);
    assert.equal((await get(s, `/api/compare/not-an-id/file/artifacts/x/index.html`)).status, 400);
  });
  it('does not serve a page whose results folder was swapped for a link', async () => {
    const data = makeData();
    const other = tempDir('swap');
    put(other, 'artifacts/baseline/1/index.html', '<p>TOP-SECRET</p>');
    const swapped = tempDir('swapped');
    put(swapped, 'offers.jsonl', `${JSON.stringify(offerRecord(ID, 'done'))}\n`);
    put(swapped, `offers/${ID}/x`, 'x');
    symlinkSync(other, path.join(swapped, 'offers', ID, 'results'));
    const s = await setup({ data: { dir: swapped, results: other } });
    const reply = await get(s, `/api/compare/${ID}/file/artifacts/baseline/1/index.html`);
    assert.equal(reply.status, 404);
    assert.ok(!reply.text.includes('TOP-SECRET'));
    assert.ok(data.dir.length > 0);
  });
  it('pastes in a linked stylesheet and picture that sit next to the page, and no others', async () => {
    const s = await setup();
    const dir = 'artifacts/helper-skill/1';
    put(s.data.results, `${dir}/page.html`, '<link rel="stylesheet" href="s.css"><link rel="stylesheet" href="https://evil.example/x.css"><link rel="stylesheet" href="../../../runs/baseline/1/diff.patch"><img src="p.png" alt=""><img src="//evil.example/t.gif">');
    put(s.data.results, `${dir}/s.css`, 'p{color:red}');
    put(s.data.results, `${dir}/p.png`, Buffer.from([137, 80, 78, 71]));
    const reply = await get(s, `/api/compare/${ID}/file/${dir}/page.html`);
    assert.ok(reply.text.includes('<style>p{color:red}</style>'));
    assert.ok(reply.text.includes('src="data:image/png;base64,'));
    assert.ok(reply.text.includes('href="https://evil.example/x.css"'), 'an outside link is left as it is: the CSP stops it');
    assert.ok(!reply.text.includes('--- a'), 'a file outside artifacts/ is never pasted in');
  });
});

describe('the result and the summary', () => {
  it('the result needs a session and the CSRF header', async () => {
    const s = await setup();
    const headers = getHeaders(s);
    delete headers.Cookie;
    assert.equal((await get(s, `/api/compare/${ID}/result`, headers)).status, 401);
    const noCsrf = getHeaders(s);
    delete noCsrf['X-Atalaya-CSRF'];
    assert.equal((await get(s, `/api/compare/${ID}/result`, noCsrf)).status, 403);
  });
  it('gives the result, and the errors by name', async () => {
    const s = await setup();
    const ok = await get(s, `/api/compare/${ID}/result`);
    assert.equal(ok.status, 200);
    assert.equal((JSON.parse(ok.text) as { arms: unknown[] }).arms.length, 2);
    assert.equal((await get(s, `/api/compare/${ID2}/result`)).status, 409);
    assert.equal((await get(s, `/api/compare/20261215-000000-ffffff/result`)).status, 404);
    assert.equal((await get(s, `/api/compare/..%2f..%2fx/result`)).status, 400);
    assert.equal((await get(s, `/api/compare/abc/result`)).status, 400);
  });
  it('a broken or newer results file gives 422, not a crash', async () => {
    for (const results of ['{broken', resultDoc({ schema_version: 9 })]) {
      const s = await setup({ data: makeData({ results }) });
      const reply = await get(s, `/api/compare/${ID}/result`);
      assert.equal(reply.status, 422);
      assert.ok(['broken', 'newer_schema'].includes((JSON.parse(reply.text) as { error: string }).error));
    }
  });
  it('the summary is in the snapshot and has the offers, with the plugin found and running allowed', async () => {
    const s = await setup();
    const snapshot = JSON.parse((await get(s, '/api/state')).text) as { compare: { pluginFound: boolean; canRun: boolean; offers: { id: string; status: string }[] } };
    assert.equal(snapshot.compare.pluginFound, true);
    assert.equal(snapshot.compare.canRun, true);
    assert.deepEqual(snapshot.compare.offers.map((o) => o.status).sort(), ['done', 'pending']);
  });
  it('the empty state: no data folder at all', async () => {
    const s = await setup({ data: { dir: path.join(tempDir('none'), 'missing'), results: '' } });
    const body = JSON.parse((await get(s, '/api/compare')).text) as { offers: unknown[]; problem: unknown };
    assert.deepEqual(body.offers, []);
    assert.equal(body.problem, null);
  });
  it('a plugin file from a newer schema is reported, not trusted', async () => {
    const data = makeData({ offers: [offerRecord(ID, 'pending', { v: 3 })] });
    const s = await setup({ data });
    const body = JSON.parse((await get(s, '/api/compare')).text) as { offers: unknown[]; problem: string };
    assert.deepEqual(body.offers, []);
    assert.equal(body.problem, 'newer_schema');
  });
});

describe('running a comparison (the only thing that spends money)', () => {
  const run = (s: Setup, id: string, body: unknown = { confirm: true }, extra: Record<string, string> = {}): Promise<Reply> => post(s, `/api/compare/${id}/run`, body, extra);

  it('needs the session, the CSRF token, the exact Origin and a JSON body, and runs nothing otherwise', async () => {
    const s = await setup();
    const noCookie = pageHeaders(s.server, { 'X-Atalaya-CSRF': s.auth.csrf });
    const noToken = pageHeaders(s.server, { Cookie: s.auth.cookie });
    const wrongOrigin = pageHeaders(s.server, { Cookie: s.auth.cookie, 'X-Atalaya-CSRF': s.auth.csrf, Origin: 'http://evil.example' });
    const crossSite = pageHeaders(s.server, { Cookie: s.auth.cookie, 'X-Atalaya-CSRF': s.auth.csrf, 'Sec-Fetch-Site': 'cross-site' });
    const notJson = pageHeaders(s.server, { Cookie: s.auth.cookie, 'X-Atalaya-CSRF': s.auth.csrf, 'Content-Type': 'text/plain' });
    const expected: [Record<string, string>, number][] = [[noCookie, 401], [noToken, 403], [wrongOrigin, 403], [crossSite, 403], [notJson, 415]];
    for (const [headers, status] of expected) {
      const reply = await raw({ port: s.server.port, method: 'POST', path: `/api/compare/${ID2}/run`, headers, body: JSON.stringify({ confirm: true }) });
      assert.equal(reply.status, status);
    }
    assert.deepEqual(s.calls.runs, []);
  });
  it('needs confirm: true in the body', async () => {
    const s = await setup();
    for (const body of [{}, { confirm: false }, { confirm: 'yes' }, { confirm: true, extra: 1 }, [], 'x']) assert.equal((await run(s, ID2, body)).status, 400, JSON.stringify(body));
    assert.deepEqual(s.calls.runs, []);
  });
  it('refuses an id that is not an id, without running anything', async () => {
    const s = await setup();
    for (const id of ['x', '2026', '20261215-101500-A1B2C3', '20261215-101500-a1b2c3x', '20261215-101500-a1b2c3;ls', '..%2f..%2f', '20261215-101500-a1b2c3%20--yes']) {
      const reply = await run(s, id);
      assert.ok([400, 404].includes(reply.status), `${id} -> ${String(reply.status)}`);
    }
    assert.deepEqual(s.calls.runs, []);
  });
  it('an unknown offer is 404 and an offer that is not waiting is 409', async () => {
    const s = await setup();
    assert.equal((await run(s, '20261215-000000-ffffff')).status, 404);
    assert.equal((await run(s, ID)).status, 409);
    assert.deepEqual(s.calls.runs, []);
  });
  it('starts a waiting offer: 202, and the plugin is asked for that id', async () => {
    const s = await setup();
    const reply = await run(s, ID2);
    assert.equal(reply.status, 202);
    assert.deepEqual(s.calls.runs, [ID2]);
  });
  it('only one at a time: two at once start one and refuse the other', async () => {
    const data = makeData({ offers: [offerRecord(ID, 'pending'), offerRecord(ID2, 'pending')] });
    const s = await setup({ data, hold: true });
    const [a, b] = await Promise.all([run(s, ID), run(s, ID2)]);
    assert.deepEqual([a.status, b.status].sort(), [202, 409]);
    assert.equal(s.calls.runs.length, 1);
    assert.equal((await run(s, ID)).status, 409);
    const summary = JSON.parse((await get(s, '/api/compare')).text) as { busyId: string | null; offers: { id: string; status: string }[] };
    assert.equal(summary.busyId, s.calls.runs[0]);
    assert.equal(summary.offers.find((o) => o.id === s.calls.runs[0])?.status, 'running');
    s.release();
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(((JSON.parse((await get(s, '/api/compare')).text)) as { busyId: string | null }).busyId, null);
  });
  it('without the plugin: 409 no_plugin, and the summary says so', async () => {
    const s = await setup({ actions: null });
    const reply = await run(s, ID2);
    assert.equal(reply.status, 409);
    assert.equal((JSON.parse(reply.text) as { error: string }).error, 'no_plugin');
    assert.equal(((JSON.parse((await get(s, '/api/compare')).text)) as { pluginFound: boolean }).pluginFound, false);
  });
  it('in view-only mode: 403, and canRun is false', async () => {
    const s = await setup({ viewOnly: true });
    assert.equal((await run(s, ID2)).status, 403);
    assert.equal((await post(s, `/api/compare/${ID2}/dismiss`, {})).status, 403);
    assert.equal(((JSON.parse((await get(s, '/api/compare')).text)) as { canRun: boolean }).canRun, false);
    assert.deepEqual(s.calls.runs, []);
  });
  it('a run that fails is reported with its reason and the offer can be tried again', async () => {
    const s = await setup({ actions: { run: () => Promise.resolve({ ok: false, error: 'The claude program was not found.' }), dismiss: () => Promise.resolve({ ok: true }) } });
    assert.equal((await run(s, ID2)).status, 202);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const summary = JSON.parse((await get(s, '/api/compare')).text) as { busyId: string | null; lastError: { offerId: string; message: string } | null };
    assert.equal(summary.busyId, null);
    assert.equal(summary.lastError?.offerId, ID2);
    assert.ok(summary.lastError);
    assert.match(summary.lastError.message, /claude program/);
  });
  it('is rate limited', async () => {
    const s = await setup({ actions: { run: () => Promise.resolve({ ok: false, error: 'x' }), dismiss: () => Promise.resolve({ ok: true }) } });
    const statuses: number[] = [];
    for (let i = 0; i < 14; i++) statuses.push((await run(s, ID2)).status);
    assert.ok(statuses.includes(429));
  });
});

describe('dismissing', () => {
  it('asks the plugin to dismiss a waiting offer, with the same protections', async () => {
    const s = await setup();
    assert.equal((await post(s, `/api/compare/${ID2}/dismiss`, {}, { Origin: 'http://evil.example' })).status, 403);
    assert.equal((await post(s, `/api/compare/x/dismiss`, {})).status, 400);
    assert.equal((await post(s, `/api/compare/20261215-000000-ffffff/dismiss`, {})).status, 404);
    assert.equal((await post(s, `/api/compare/${ID2}/dismiss`, {})).status, 200);
    assert.deepEqual(s.calls.dismissed, [ID2]);
  });
});

describe('the summary is pushed when the files change', () => {
  it('publishes a compare event when offers.jsonl changes, and not when nothing changed', async () => {
    const data = makeData({ offers: [] });
    const s = await setup({ data });
    const seen: unknown[] = [];
    const original = s.server.ctx.hub.publish.bind(s.server.ctx.hub);
    s.server.ctx.hub.publish = (type, payload): void => {
      if (type === 'compare') seen.push(payload);
      original(type, payload);
    };
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(seen.length, 0);
    writeFileSync(path.join(data.dir, 'offers.jsonl'), `${JSON.stringify(offerRecord(ID2, 'pending'))}\n`);
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(seen.length, 1);
  });
});

describe('the cap on spending reaches the page and the plugin', () => {
  const plugin = (acceptsCap: boolean): string => {
    const ctDir = tempDir('plugin');
    put(ctDir, 'scripts/offer.py', `import json, os, sys\njson.dump(sys.argv[1:], open(os.path.join(os.environ['CT_JOURNAL_DIR'], 'argv.json'), 'w'))\n${acceptsCap ? '# --budget-per-run\\n' : ''}`);
    return ctDir;
  };
  const summaryOf = async (acceptsCap: boolean, budgetPerRun?: number): Promise<{ budgetPerRun: number | null }> => {
    const data = makeData({ offers: [offerRecord(ID2, 'pending')] });
    const server = await startServer({
      port: 0,
      version: '0.0.0-test',
      source: quietSource(),
      home: tempDir('home'),
      compare: { dataDir: data.dir, ctDir: plugin(acceptsCap), ...(budgetPerRun === undefined ? {} : { budgetPerRun }) },
    });
    open.push(server);
    const auth = await login(server);
    const reply = await raw({ port: server.port, path: '/api/compare', headers: { Host: `localhost:${String(server.port)}`, 'Sec-Fetch-Site': 'same-origin', Cookie: auth.cookie, 'X-Atalaya-CSRF': auth.csrf } });
    return JSON.parse(reply.text) as { budgetPerRun: number | null };
  };
  it('0.25 by default and the configured amount when the plugin accepts it', async () => {
    assert.equal((await summaryOf(true)).budgetPerRun, 0.25);
    assert.equal((await summaryOf(true, 0.6)).budgetPerRun, 0.6);
  });
  it('null for an older plugin, so the dialog says that runs have no cap', async () => {
    assert.equal((await summaryOf(false)).budgetPerRun, null);
  });
});
