// Checks on every request, before anything else. In `onRequest`, in this order:
//  1. The remote address is loopback.                                      -> else 403
//  2. Host is exactly localhost:<port> or 127.0.0.1:<port>.                -> else 421 (DNS rebinding)
//     With Host 127.0.0.1 only GET /api/health is served; GET / is redirected (308) to localhost.
//     The path must be plain and canonical: only letters, digits and . _ ~ - /, no // and no . or ..
//     segment. Anything else (a `%` above all, or `;`) is -> 400. The router would decode "/%61pi/state" into
//     "/api/state", so no rule ever reads the raw URL to decide: they use the route Fastify matched.
//  3. OPTIONS                                                               -> 403 (there is no CORS)
//  4. Methods that change something: exact Origin, Sec-Fetch-Site same-origin when present
//     (-> 403) and Content-Type application/json (-> 415).
//  5. GET under /api: Sec-Fetch-Site same-origin or none, and an Origin, if sent, must be our own.
//     The event stream demands Sec-Fetch-Site: same-origin exactly.
//  6. EVERY route needs the session cookie (-> 401) unless it was marked `public` when it was registered
//     (health, the key exchange and the page shell), and ALL of them, reads included, also need the CSRF token
//     (-> 403). The browser sends the cookie to every localhost port, so the cookie alone proves nothing; the
//     token is only handed out in the answer of the key exchange and lives in the page's sessionStorage.
//     It travels in the X-Atalaya-CSRF header, or, for the event stream (EventSource cannot set headers), in
//     the `csrf` query parameter. A route that nobody marked is therefore closed: when in doubt, it says no.
// Every rejection is counted by kind (never logged with its content).
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { CSRF_HEADER, SESSION_COOKIE, artifactReadToken, sameSecret } from './auth.ts';
import type { Context } from './context.ts';
import type { RateGroup } from './fastify-types.ts';
import { MESSAGES, sendError } from './replies.ts';
import { ARTIFACT_CSP } from './compare-csp.ts';

export const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "frame-src 'self'",
  "font-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "require-trusted-types-for 'script'",
  "trusted-types 'none'",
].join('; ');

export const SECURITY_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'Content-Security-Policy': CSP,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
});

export type RejectionKind = 'remote' | 'host' | 'path' | 'options' | 'origin' | 'sec-fetch-site' | 'content-type' | 'no-session' | 'csrf' | 'rate' | 'hook';

const MUTATIONS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const LOOPBACK = new Set(['127.0.0.1', '::ffff:127.0.0.1']);
const RATE_LIMITS: Readonly<Record<RateGroup, number>> = { answer: 120, open: 10, compare: 10 };

function pathOnly(url: string): string {
  const i = url.indexOf('?');
  return i === -1 ? url : url.slice(0, i);
}

/** Plain paths only: no percent-encoding, no `;`, no `\`, no empty, `.` or `..` segments. */
export function isCanonicalPath(route: string): boolean {
  if (!/^\/[A-Za-z0-9._~/-]*$/.test(route)) return false;
  return !route.slice(1).split('/').some((segment, i, all) => segment === '.' || segment === '..' || (segment === '' && i < all.length - 1));
}

/** One query parameter of the raw URL (what an EventSource can send instead of a header). */
function queryParam(url: string, name: string): string | undefined {
  const i = url.indexOf('?');
  if (i === -1) return undefined;
  return new URLSearchParams(url.slice(i + 1)).get(name) ?? undefined;
}

function header(req: FastifyRequest, name: string): string | undefined {
  const value = req.headers[name];
  return Array.isArray(value) ? value.join(',') : value;
}

export function isJson(type: string | undefined): boolean {
  if (type === undefined) return false;
  return type.split(';')[0]?.trim().toLowerCase() === 'application/json';
}

/** Per-group limit over a sliding 60 s window (one user, one machine). */
export class RateLimiter {
  readonly #marks = new Map<RateGroup, number[]>();

  allow(group: RateGroup, limit: number, now: number): boolean {
    const live = (this.#marks.get(group) ?? []).filter((t) => t > now - 60_000);
    if (live.length >= limit) {
      this.#marks.set(group, live);
      return false;
    }
    live.push(now);
    this.#marks.set(group, live);
    return true;
  }
}

export function registerSecurity(app: FastifyInstance, ctx: Context): void {
  const { config } = ctx;
  const limiter = new RateLimiter();

  const reject = (req: FastifyRequest, reply: FastifyReply, status: number, kind: RejectionKind, code: string, message: string): FastifyReply => {
    req.rejection = kind;
    ctx.rejections.count(kind);
    return sendError(reply, status, code, message);
  };

  app.addHook('onRequest', async (req, reply) => {
    const remote = req.socket.remoteAddress ?? '';
    if (!LOOPBACK.has(remote)) {
      await reject(req, reply, 403, 'remote', 'remote', MESSAGES.remote);
      return reply;
    }
    const host = header(req, 'host') ?? '';
    if (!config.allowedHosts.has(host)) {
      await reject(req, reply, 421, 'host', 'host_not_allowed', MESSAGES.host);
      return reply;
    }
    const route = pathOnly(req.url);
    if (!isCanonicalPath(route)) {
      await reject(req, reply, 400, 'path', 'bad_path', MESSAGES.path);
      return reply;
    }
    if (host.startsWith('127.0.0.1:')) {
      // Only health checks by IP are served; the page itself lives at localhost (one origin, one cookie jar).
      if (req.method === 'GET' && route === '/api/health') return;
      if (req.method === 'GET' && route === '/') {
        await reply.code(308).header('Location', `${config.origin}/`).send();
        return reply;
      }
      await reject(req, reply, 421, 'host', 'host_not_allowed', MESSAGES.host);
      return reply;
    }
    if (req.method === 'OPTIONS') {
      await reject(req, reply, 403, 'options', 'no_cors', MESSAGES.options);
      return reply;
    }
    // Spelled any way, a path that looks like /api is treated as API (the router matches it case-sensitively).
    const apiish = /^\/api(?:\/|$)/i.test(route);
    const origin = header(req, 'origin');
    const site = header(req, 'sec-fetch-site');
    if (MUTATIONS.has(req.method)) {
      if (origin !== config.origin) {
        await reject(req, reply, 403, 'origin', 'origin_not_allowed', MESSAGES.origin);
        return reply;
      }
      if (site !== undefined && site !== 'same-origin') {
        await reject(req, reply, 403, 'sec-fetch-site', 'other_site', MESSAGES.secFetchSite);
        return reply;
      }
      if (!isJson(header(req, 'content-type'))) {
        await reject(req, reply, 415, 'content-type', 'json_only', MESSAGES.contentType);
        return reply;
      }
    } else if (apiish) {
      if (origin !== undefined && origin !== config.origin) {
        await reject(req, reply, 403, 'origin', 'origin_not_allowed', MESSAGES.origin);
        return reply;
      }
      const stream = req.routeOptions.config.sse === true;
      const siteOk = stream ? site === 'same-origin' : site === undefined || site === 'same-origin' || site === 'none';
      if (!siteOk) {
        await reject(req, reply, 403, 'sec-fetch-site', 'other_site', MESSAGES.secFetchSite);
        return reply;
      }
    }

    // Session cookie and CSRF token for every route that was not marked public. The decision uses the route
    // Fastify matched (`routeOptions`), never the raw URL. A public route can only live under /api by being
    // registered there: a wildcard (the page shell) never makes an /api-looking path public.
    const matched = req.routeOptions.url ?? '';
    const isPublic = req.routeOptions.config.public === true && (!apiish || matched.startsWith('/api/'));
    if (!isPublic) {
      const session = ctx.auth.find(req.cookies[SESSION_COOKIE]);
      if (session === null) {
        await reject(req, reply, 401, 'no-session', 'no_session', MESSAGES.noSession);
        return reply;
      }
      req.sessionHash = session.hash;
      // The header carries the session token. In an address (`?csrf=`), where a frame or an event stream cannot set a
      // header, the stream may carry the session token, but an artifact only a read-only token for its own offer.
      const isArtifact = req.routeOptions.config.artifact === true;
      const offerId = (req.params as { id?: unknown } | undefined)?.id;
      const fromHeader = header(req, CSRF_HEADER);
      const fromQuery = req.routeOptions.config.sse === true || isArtifact ? queryParam(req.url, 'csrf') : undefined;
      const expected = fromHeader !== undefined || !isArtifact ? session.csrf : typeof offerId === 'string' ? artifactReadToken(session.csrf, offerId) : null;
      const token = fromHeader ?? fromQuery;
      if (token === undefined || expected === null || !sameSecret(token, expected)) {
        await reject(req, reply, 403, 'csrf', 'csrf', MESSAGES.csrf);
        return reply;
      }
    }
  });

  app.addHook('preHandler', async (req, reply) => {
    const group = req.routeOptions.config.rate;
    if (group === undefined) return;
    if (!limiter.allow(group, RATE_LIMITS[group], ctx.now())) {
      await reject(req, reply, 429, 'rate', 'too_many', MESSAGES.rate);
      return reply;
    }
  });

  app.addHook('onSend', async (req, reply, body) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) reply.header(name, value);
    if (req.routeOptions.config.artifact === true) {
      // Other people's pages: no loading, no running, no leaving, and only inside our own sandboxed frame.
      reply.header('Content-Security-Policy', ARTIFACT_CSP);
      reply.header('X-Frame-Options', 'SAMEORIGIN');
    }
    if (pathOnly(req.url).startsWith('/api/')) reply.header('Cache-Control', 'no-store');
    return body;
  });
}
