// The attack battery: each test plays an attacker against a real server on 127.0.0.1 and checks
// that it is turned away. Everything runs in demo mode: no Claude Code, no real data.
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import { after, before, describe, it } from 'node:test';
import type { RunningServer } from '../src/server/listen.ts';
import { demoServer, login, pageHeaders, raw, type LoggedIn } from './helpers/http.ts';

let server: RunningServer;
let session: LoggedIn;

before(async () => {
  server = await demoServer();
  session = await login(server);
});

after(async () => {
  await server.close();
});

const authed = (extra: Record<string, string> = {}): Record<string, string> =>
  pageHeaders(server, { Cookie: session.cookie, 'X-Atalaya-CSRF': session.csrf, ...extra });

describe('foreign Host header (DNS rebinding)', () => {
  const hosts = ['evil.example.com', 'evil.example.com:80', `evil.example.com:PORT`, 'localhost:9', 'localhost', '127.0.0.1', '192.168.1.20:4377', '[::1]:4377', ''];
  for (const host of hosts) {
    it(`answers 421 to Host "${host}", even with a valid session`, async () => {
      const value = host.replace('PORT', String(server.port));
      const headers = authed();
      if (value === '') delete headers.Host;
      else headers.Host = value;
      const reply = await raw({ port: server.port, path: '/api/state', headers });
      assert.equal(reply.status, 421);
      assert.doesNotMatch(reply.text, /terminals/);
    });
  }

  it('serves the page only at localhost: Host 127.0.0.1 gets a redirect, and only health works by IP', async () => {
    const ip = `127.0.0.1:${String(server.port)}`;
    const page = await raw({ port: server.port, path: '/', headers: { Host: ip } });
    assert.equal(page.status, 308);
    assert.equal(page.headers.location, `http://localhost:${String(server.port)}/`);
    const health = await raw({ port: server.port, path: '/api/health', headers: { Host: ip } });
    assert.equal(health.status, 200);
    const state = await raw({ port: server.port, path: '/api/state', headers: authed({ Host: ip }) });
    assert.equal(state.status, 421);
  });

  it('turns away a request that does not come from loopback', async () => {
    const reply = await server.app.inject({
      method: 'GET',
      url: '/api/health',
      remoteAddress: '192.168.1.50',
      headers: { host: `localhost:${String(server.port)}` },
    });
    assert.equal(reply.statusCode, 403);
  });
});

describe('foreign Origin (CSRF from another site)', () => {
  const origins = ['http://evil.example.com', 'https://evil.example.com', 'null', 'http://localhost', 'http://127.0.0.1:PORT', 'https://localhost:PORT'];
  for (const origin of origins) {
    it(`rejects a state change with Origin "${origin}" even with cookie and token`, async () => {
      const value = origin.replace('PORT', String(server.port));
      const reply = await raw({ port: server.port, method: 'POST', path: '/api/logout', headers: authed({ Origin: value }), body: '{}' });
      assert.equal(reply.status, 403);
      assert.equal(server.ctx.auth.activeSessions, 1, 'the session must survive');
    });
  }

  it('rejects a state change with no Origin at all', async () => {
    const headers = authed();
    delete headers.Origin;
    const reply = await raw({ port: server.port, method: 'POST', path: '/api/logout', headers, body: '{}' });
    assert.equal(reply.status, 403);
  });

  it('rejects a foreign Origin on reads too', async () => {
    const reply = await raw({ port: server.port, path: '/api/state', headers: authed({ Origin: 'http://evil.example.com' }) });
    assert.equal(reply.status, 403);
  });

  it('rejects Sec-Fetch-Site cross-site and same-site', async () => {
    for (const site of ['cross-site', 'same-site']) {
      const write = await raw({ port: server.port, method: 'POST', path: '/api/logout', headers: authed({ 'Sec-Fetch-Site': site }), body: '{}' });
      assert.equal(write.status, 403, site);
      const read = await raw({ port: server.port, path: '/api/state', headers: authed({ 'Sec-Fetch-Site': site }) });
      assert.equal(read.status, 403, site);
    }
  });

  it('rejects a state change that is not JSON (a plain HTML form)', async () => {
    const reply = await raw({ port: server.port, method: 'POST', path: '/api/logout', headers: authed({ 'Content-Type': 'application/x-www-form-urlencoded' }), body: 'a=1' });
    assert.equal(reply.status, 415);
    const plain = await raw({ port: server.port, method: 'POST', path: '/api/logout', headers: authed({ 'Content-Type': 'text/plain' }), body: '{}' });
    assert.equal(plain.status, 415);
  });

  it('rejects a state change without the CSRF token, or with a wrong one', async () => {
    const missing = authed();
    delete missing['X-Atalaya-CSRF'];
    assert.equal((await raw({ port: server.port, method: 'POST', path: '/api/logout', headers: missing, body: '{}' })).status, 403);
    const wrong = await raw({ port: server.port, method: 'POST', path: '/api/logout', headers: authed({ 'X-Atalaya-CSRF': 'x'.repeat(43) }), body: '{}' });
    assert.equal(wrong.status, 403);
    assert.equal(server.ctx.auth.activeSessions, 1);
  });
});

describe('no start key, no session', () => {
  const protectedRoutes = ['/api/state', '/api/events', '/api/session'];
  for (const route of protectedRoutes) {
    it(`GET ${route} without a cookie is 401`, async () => {
      const reply = await raw({ port: server.port, path: route, headers: pageHeaders(server) });
      assert.equal(reply.status, 401);
    });
  }

  it('a made-up or truncated cookie is 401', async () => {
    for (const cookie of ['atalaya_session=abc', 'atalaya_session=', session.cookie.slice(0, 20), `atalaya_session=${'A'.repeat(500)}`]) {
      const reply = await raw({ port: server.port, path: '/api/state', headers: pageHeaders(server, { Cookie: cookie, 'X-Atalaya-CSRF': session.csrf }) });
      assert.equal(reply.status, 401, cookie);
    }
  });

  it('an unknown /api route is 401 without a session and 404 with one', async () => {
    assert.equal((await raw({ port: server.port, path: '/api/nope', headers: pageHeaders(server) })).status, 401);
    assert.equal((await raw({ port: server.port, path: '/api/nope', headers: authed() })).status, 404);
  });

  it('only health, the page shell and the key exchange are public', async () => {
    assert.equal((await raw({ port: server.port, path: '/api/health', headers: pageHeaders(server) })).status, 200);
    const shell = await raw({ port: server.port, path: '/', headers: { Host: `localhost:${String(server.port)}` } });
    assert.equal(shell.status, 200);
    assert.doesNotMatch(shell.text, /demo-0001|docs-site/);
  });

  it('the start key works once and a wrong key never burns it', async () => {
    const fresh = await demoServer();
    try {
      const attempt = (key: string) => raw({ port: fresh.port, method: 'POST', path: '/api/session', headers: pageHeaders(fresh), body: JSON.stringify({ key }) });
      assert.equal((await attempt('not-the-key')).status, 401);
      assert.equal((await attempt(fresh.ctx.auth.startKey)).status, 200);
      assert.equal((await attempt(fresh.ctx.auth.startKey)).status, 401, 'second use');
    } finally {
      await fresh.close();
    }
  });

  it('rejects malformed key-exchange bodies', async () => {
    const fresh = await demoServer();
    try {
      for (const body of ['{}', '{"key":1}', '{"key":"a","extra":true}', 'not json', '[]']) {
        const reply = await raw({ port: fresh.port, method: 'POST', path: '/api/session', headers: pageHeaders(fresh), body });
        assert.ok(reply.status === 400 || reply.status === 401, `${body} -> ${String(reply.status)}`);
        assert.ok(!fresh.ctx.auth.keyUsed);
      }
    } finally {
      await fresh.close();
    }
  });

  it('limits guessing: the 11th attempt in a minute is 429', async () => {
    const fresh = await demoServer();
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 12; i++) {
        const reply = await raw({ port: fresh.port, method: 'POST', path: '/api/session', headers: pageHeaders(fresh), body: JSON.stringify({ key: `guess-${String(i)}` }) });
        statuses.push(reply.status);
      }
      assert.equal(statuses[9], 401);
      assert.equal(statuses[10], 429);
      assert.equal(fresh.ctx.auth.activeSessions, 0);
    } finally {
      await fresh.close();
    }
  });
});

describe('OPTIONS and CORS', () => {
  it('answers 403 to a preflight and sends no CORS headers', async () => {
    const reply = await raw({
      port: server.port,
      method: 'OPTIONS',
      path: '/api/logout',
      headers: {
        Host: `localhost:${String(server.port)}`,
        Origin: 'http://evil.example.com',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type,x-atalaya-csrf',
      },
    });
    assert.equal(reply.status, 403);
    assert.equal(reply.headers['access-control-allow-origin'], undefined);
    assert.equal(reply.headers['access-control-allow-methods'], undefined);
  });

  it('answers 403 to OPTIONS on every path, even with a valid session', async () => {
    for (const route of ['/', '/api/state', '/api/events', '/api/health', '/anything']) {
      const reply = await raw({ port: server.port, method: 'OPTIONS', path: route, headers: authed() });
      assert.equal(reply.status, 403, route);
    }
  });

  it('never sends Access-Control-Allow-* on normal answers', async () => {
    const reply = await raw({ port: server.port, path: '/api/state', headers: authed() });
    assert.equal(reply.status, 200);
    assert.equal(reply.headers['access-control-allow-origin'], undefined);
    assert.equal(reply.headers['access-control-allow-credentials'], undefined);
  });
});

describe('a request from another local port (a dev server on the same machine)', () => {
  it('is rejected even when it carries the real cookie and token', async () => {
    // A second server on another port plays "a web app on localhost:<other port>" that has somehow
    // got hold of the cookie and the token, and calls Atalaya the way a browser page would.
    const result = await new Promise<{ read: number; write: number }>((resolve, reject) => {
      const other = http.createServer((_req, res) => {
        const otherPort = (other.address() as net.AddressInfo).port;
        const headers = authed({ Origin: `http://localhost:${String(otherPort)}`, 'Sec-Fetch-Site': 'same-site' });
        void Promise.all([
          raw({ port: server.port, path: '/api/state', headers }),
          raw({ port: server.port, method: 'POST', path: '/api/logout', headers, body: '{}' }),
        ])
          .then(([read, write]) => {
            res.end('done');
            other.close();
            resolve({ read: read.status, write: write.status });
          })
          .catch(reject);
      });
      other.listen(0, '127.0.0.1', () => {
        const otherPort = (other.address() as net.AddressInfo).port;
        http.get({ host: '127.0.0.1', port: otherPort }, (r) => r.resume()).on('error', reject);
      });
    });
    assert.equal(result.read, 403);
    assert.equal(result.write, 403);
    assert.equal(server.ctx.auth.activeSessions, 1);
  });

  it('is rejected when it uses its own port as Host', async () => {
    const reply = await raw({ port: server.port, path: '/api/state', headers: authed({ Host: 'localhost:3000', Origin: 'http://localhost:3000' }) });
    assert.equal(reply.status, 421);
  });
});

describe('binding', () => {
  it('listens on 127.0.0.1 and nothing else', () => {
    const address = server.app.server.address() as net.AddressInfo;
    assert.equal(address.address, '127.0.0.1');
    assert.equal(address.family, 'IPv4');
  });

  const connect = (host: string, port: number): Promise<string> =>
    new Promise((resolve) => {
      const socket = net.connect({ host, port, timeout: 2_000 });
      socket.once('connect', () => {
        socket.destroy();
        resolve('connected');
      });
      socket.once('timeout', () => {
        socket.destroy();
        resolve('timeout');
      });
      socket.once('error', (error: NodeJS.ErrnoException) => {
        resolve(error.code ?? 'error');
      });
    });

  it('refuses a connection to the IP of every network interface', async (t) => {
    const addresses = Object.values(os.networkInterfaces())
      .flatMap((list) => list ?? [])
      .filter((entry) => !entry.internal && entry.family === 'IPv4')
      .map((entry) => entry.address);
    if (addresses.length === 0) {
      t.skip('this machine has no non-loopback IPv4 address');
      return;
    }
    for (const address of addresses) {
      assert.equal(await connect(address, server.port), 'ECONNREFUSED', address);
    }
  });

  it('does not answer on the IPv6 loopback or the unspecified address either', async () => {
    const results = await Promise.all([connect('::1', server.port), connect('::', server.port)]);
    for (const result of results) assert.notEqual(result, 'connected');
  });

  it('a second instance on the same port cannot take it over', async () => {
    const { startServer } = await import('../src/server/listen.ts');
    await assert.rejects(startServer({ port: server.port, version: '0.0.0-test', demo: true }), /EADDRINUSE/);
  });
});

describe('response headers and cookie', () => {
  it('sets HttpOnly, SameSite=Strict, Path=/ and no Domain on the session cookie', async () => {
    const fresh = await demoServer();
    try {
      const reply = await raw({ port: fresh.port, method: 'POST', path: '/api/session', headers: pageHeaders(fresh), body: JSON.stringify({ key: fresh.ctx.auth.startKey }) });
      const cookie = reply.headers['set-cookie']?.[0] ?? '';
      assert.match(cookie, /HttpOnly/i);
      assert.match(cookie, /SameSite=Strict/i);
      assert.match(cookie, /Path=\//);
      assert.doesNotMatch(cookie, /Domain=/i);
      assert.doesNotMatch(cookie, /Max-Age|Expires/i, 'a session cookie: gone when the browser closes');
    } finally {
      await fresh.close();
    }
  });

  it('sends a strict CSP and the other protective headers on pages and on the API', async () => {
    for (const route of ['/', '/api/state', '/api/health', '/missing']) {
      const reply = await raw({ port: server.port, path: route, headers: authed() });
      const csp = String(reply.headers['content-security-policy']);
      assert.match(csp, /default-src 'none'/, route);
      assert.match(csp, /frame-ancestors 'none'/, route);
      assert.match(csp, /script-src 'self'(?:;|$)/, route);
      assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval|https?:|\*/, route);
      assert.equal(reply.headers['x-content-type-options'], 'nosniff');
      assert.equal(reply.headers['referrer-policy'], 'no-referrer');
      if (route.startsWith('/api/')) assert.equal(reply.headers['cache-control'], 'no-store');
    }
  });

  it('error answers do not leak internals', async () => {
    const reply = await raw({ port: server.port, method: 'POST', path: '/api/logout', headers: authed(), body: '{bad json' });
    assert.equal(reply.status, 400);
    assert.doesNotMatch(reply.text, /stack|node_modules|\/src\//i);
  });

  it('the page loads nothing from outside', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const path = await import('node:path');
    const dir = path.resolve(import.meta.dirname, '..', 'web');
    // What the browser runs or renders: pages, scripts and styles, in every sub-folder (fonts are binary).
    const files = readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((name) => /\.(?:html|js|css)$/.test(name));
    assert.ok(files.includes('index.html') && files.includes('app.js') && files.includes('style.css'));
    for (const name of files) {
      const text = readFileSync(path.join(dir, name), 'utf8');
      assert.doesNotMatch(text, /https?:\/\//, name);
      assert.doesNotMatch(text, /\sinnerHTML|eval\(|document\.write/, name);
    }
    const html = readFileSync(path.join(dir, 'index.html'), 'utf8');
    assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)/i, 'no inline scripts');
    assert.doesNotMatch(html, /\sstyle=|<style/i, 'no inline styles');
  });

  it('does not serve files outside the web folder', async () => {
    for (const route of ['/../package.json', '/%2e%2e/package.json', '/.env', '/..%2fpackage.json', '/%00']) {
      const reply = await raw({ port: server.port, path: route, headers: { Host: `localhost:${String(server.port)}` } });
      assert.ok(reply.status === 404 || reply.status === 400, `${route} -> ${String(reply.status)}`);
      assert.doesNotMatch(reply.text, /atalaya-cc/);
    }
  });
});

describe('rejections are counted', () => {
  it('counts by kind without storing content', () => {
    assert.ok(server.ctx.rejections.get('host') > 0);
    assert.ok(server.ctx.rejections.get('origin') > 0);
    assert.ok(server.ctx.rejections.get('no-session') > 0);
    assert.ok(server.ctx.rejections.get('options') > 0);
    assert.ok(server.ctx.rejections.get('csrf') > 0);
    assert.ok(server.ctx.rejections.total > 0);
  });
});
