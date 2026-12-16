// The Fastify application: security layer, API routes and the page. It does not listen (see listen.ts);
// tests use it with inject() or through listen.ts.
import path from 'node:path';
import fastifyCookie from '@fastify/cookie';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Snapshot } from '../shared/api.ts';
import { packageRoot } from '../util/root.ts';
import { BODY_MAX_BYTES } from '../shared/constants.ts';
import { SESSION_COOKIE } from './auth.ts';
import { capabilities, type Context } from './context.ts';
import { registerActionRoutes } from './routes-actions.ts';
import { registerCompareRoutes } from './routes-compare.ts';
import './fastify-types.ts';
import { MESSAGES, sendError } from './replies.ts';
import { registerSecurity, SECURITY_HEADERS } from './security.ts';
import { registerStatic } from './static.ts';

/** Folder with the page (web/), next to src/ and dist/. */
export const WEB_DIR = path.join(packageRoot(), 'web');

interface FastifyErrorLike {
  readonly statusCode?: number;
  readonly validation?: unknown;
}

export function buildSnapshot(ctx: Context): Snapshot {
  return {
    epoch: ctx.hub.epoch,
    seq: ctx.hub.seq,
    demo: ctx.source.demo,
    terminals: ctx.source.terminals(),
    flows: ctx.source.flows(),
    history: ctx.history.snapshot(),
    waits: [...ctx.waits.list(), ...(ctx.source.waits?.() ?? [])],
    can: capabilities(ctx),
    health: ctx.source.health(),
    compare: ctx.compare.summary(),
    notices: [...(ctx.notices?.list() ?? []), ...(ctx.source.notices?.() ?? [])],
  };
}

export async function buildApp(ctx: Context, webDir: string = WEB_DIR): Promise<FastifyInstance> {
  const app = Fastify({
    logger: false,
    bodyLimit: BODY_MAX_BYTES,
    trustProxy: false,
    onProtoPoisoning: 'error',
    onConstructorPoisoning: 'error',
    return503OnClosing: true,
    ajv: { customOptions: { removeAdditional: false, coerceTypes: false, useDefaults: false } },
  });

  // JSON only: drop the text/plain reader Fastify ships with.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('application/json', { parseAs: 'string', bodyLimit: BODY_MAX_BYTES }, app.getDefaultJsonParser('error', 'error'));

  app.decorateRequest('sessionHash', null);
  app.decorateRequest('rejection', null);

  await app.register(fastifyCookie);
  registerSecurity(app, ctx);

  app.get('/api/health', { config: { public: true } }, () => ({ ok: true, version: ctx.version }));

  // Exchange the start key for the session cookie and the CSRF token.
  app.post<{ Body: { key: string } }>(
    '/api/session',
    {
      // No rate group: only WRONG keys are counted (below), so spending the allowance cannot lock out the right key.
      config: { public: true },
      schema: {
        body: { type: 'object', required: ['key'], additionalProperties: false, properties: { key: { type: 'string', minLength: 1, maxLength: 256 } } },
      },
    },
    (req, reply) => {
      const result = ctx.auth.redeem(req.body.key);
      if (result === null) {
        if (ctx.auth.noteWrongKey(ctx.now())) return sendError(reply, 401, 'bad_key', MESSAGES.badKey);
        req.rejection = 'rate';
        ctx.rejections.count('rate');
        return sendError(reply, 429, 'too_many', MESSAGES.rate);
      }
      reply.setCookie(SESSION_COOKIE, result.cookie, { httpOnly: true, sameSite: 'strict', path: '/' });
      return { csrf: result.session.csrf, demo: ctx.source.demo, version: ctx.version };
    },
  );

  // Who am I: the page calls this to check its session. It needs the cookie AND the CSRF token like every other
  // route, and it never hands the token out: only the key exchange does.
  app.get('/api/session', () => ({ demo: ctx.source.demo, version: ctx.version }));

  app.post('/api/logout', (req, reply) => {
    if (req.sessionHash !== null) {
      ctx.hub.closeSession(req.sessionHash);
      ctx.auth.end(req.sessionHash);
    }
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/state', () => buildSnapshot(ctx));

  registerActionRoutes(app, ctx);
  registerCompareRoutes(app, ctx);

  app.get('/api/events', { config: { sse: true } }, (req, reply) => {
    if (req.sessionHash === null) return sendError(reply, 401, 'no_session', MESSAGES.noSession);
    reply.hijack();
    const lastEventId = req.headers['last-event-id'];
    ctx.hub.connect(reply.raw, req.sessionHash, lastEventId, SECURITY_HEADERS);
    return reply;
  });

  app.setErrorHandler((error: FastifyErrorLike & Error, _req, reply) => {
    const status = error.statusCode ?? 500;
    if (status >= 400 && status < 500) return sendError(reply, status, error.validation === undefined ? 'bad_request' : 'invalid_body', 'The request is not valid.');
    return sendError(reply, 500, 'internal', MESSAGES.internal);
  });
  app.setNotFoundHandler((_req, reply) => sendError(reply, 404, 'not_found', MESSAGES.notFound));

  registerStatic(app, webDir);
  return app;
}
