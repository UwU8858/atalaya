// The Compare routes. All of them go through the same layer as the rest (src/server/security.ts): loopback address,
// Host, session cookie and CSRF token. The two that change something (run, dismiss) also need the exact Origin, a JSON
// body and a rate limit. The artifacts (pages and pictures that other people's code produced) are served with a CSP
// of their own and only inside a sandboxed frame; see compare-csp.ts and docs/threat-model.md.
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { OFFER_ID } from '../shared/compare.ts';
import { inlineLinked } from '../compare/inline.ts';
import { isServableArtifact, ARTIFACT_TYPES, findOffer, readResult, resultsRoot } from '../compare/store.ts';
import { readWholeSafe, resolveInside } from '../compare/safe-path.ts';
import { SESSION_COOKIE, artifactReadToken } from './auth.ts';
import type { Context } from './context.ts';
import { sendError } from './replies.ts';

const ID = { type: 'string', pattern: OFFER_ID.source } as const;
const MAX_FILE = 1024 * 1024;

export function registerCompareRoutes(app: FastifyInstance, ctx: Context): void {
  const { compare } = ctx;

  app.get('/api/compare', () => compare.summary());

  app.get<{ Params: { id: string } }>('/api/compare/:id/result', { schema: { params: { type: 'object', required: ['id'], properties: { id: ID } } } }, (req, reply) => {
    const result = readResult(ctx.compareDataDir, req.params.id);
    if (!('error' in result)) {
      // The frames of this offer's pages get a read-only token, not the session token (see artifactReadToken).
      const session = ctx.auth.find(req.cookies[SESSION_COOKIE]);
      return session === null ? result : { ...result, readToken: artifactReadToken(session.csrf, req.params.id) };
    }
    const status = result.error === 'not_found' ? 404 : result.error === 'no_results' ? 409 : 422;
    return sendError(reply, status, result.error, 'The results of this comparison cannot be shown.');
  });

  // A GET inside an iframe cannot set headers, so a token travels in the `csrf` query parameter. It is NOT the session
  // token but a read-only one for this offer (`readToken` of the result), good only on this route. The session cookie
  // is still required: nothing about this route is public.
  app.get<{ Params: { id: string; '*': string } }>(
    '/api/compare/:id/file/*',
    { config: { artifact: true }, schema: { params: { type: 'object', required: ['id'], properties: { id: ID } } } },
    (req, reply) => {
      const rel = req.params['*'];
      const found = findOffer(ctx.compareDataDir, req.params.id);
      const root = found === null ? null : resultsRoot(ctx.compareDataDir, found.record);
      const type = ARTIFACT_TYPES[path.posix.extname(rel).toLowerCase()];
      const file = root === null || !isServableArtifact(rel) ? null : resolveInside(root, rel);
      if (root === null || file === null || type === undefined) return sendError(reply, 404, 'not_found', 'Not found.');
      let body: Buffer | string | null = readWholeSafe(file, MAX_FILE);
      if (body === null) return sendError(reply, 404, 'not_found', 'Not found.');
      if (type.startsWith('text/html')) body = inlineLinked(body.toString('utf8'), root, rel);
      return reply.code(200).type(type).send(body);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/compare/:id/run',
    {
      config: { rate: 'compare' },
      schema: {
        params: { type: 'object', required: ['id'], properties: { id: ID } },
        // The only action of Atalaya that spends money: the body must say so on purpose.
        body: { type: 'object', required: ['confirm'], additionalProperties: false, properties: { confirm: { const: true } } },
      },
    },
    (req, reply) => {
      const result = compare.run(req.params.id);
      if (!result.ok) return sendError(reply, result.status, result.code, result.message);
      return reply.code(202).send({ ok: true });
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/compare/:id/dismiss',
    {
      config: { rate: 'compare' },
      schema: { params: { type: 'object', required: ['id'], properties: { id: ID } }, body: { type: 'object', additionalProperties: false } },
    },
    async (req, reply) => {
      const result = await compare.dismiss(req.params.id);
      if (!result.ok) return sendError(reply, result.status, result.code, result.message);
      return { ok: true };
    },
  );
}
