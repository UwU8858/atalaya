// The routes that WRITE to terminals: answer a wait, open a terminal. They are the most careful ones, and all go
// through the same layer as the rest (src/server/security.ts): loopback address, Host, exact Origin, Sec-Fetch-Site,
// JSON only, session cookie and CSRF token, plus a rate limit. Nothing here trusts the body: the wait
// service and the opener check every value again.
import type { FastifyInstance } from 'fastify';
import type { AnswerBody } from '../shared/waits.ts';
import { ANSWER_DECISIONS, ANSWER_TEXT_MAX, OPTIONS_SHOWN } from '../shared/waits.ts';
import type { Context } from './context.ts';
import { DEMO_FOLDERS } from './demo.ts';
import { sendError } from './replies.ts';

const ID = { type: 'string', pattern: '^[0-9a-f]{16}$' } as const;

interface OpenBody {
  folderId: string;
  subfolder?: string;
  name: string;
  task: string;
}

export function registerActionRoutes(app: FastifyInstance, ctx: Context): void {
  // The allowed folders, by opaque id. In demo mode, invented ones (opening stays off: canOpen is false).
  app.get('/api/folders', () => ({
    folders: ctx.source.demo ? DEMO_FOLDERS : ctx.folders.list().map((f) => ({ id: f.id, name: f.name, path: f.path })),
    canOpen: ctx.opener.canOpen,
  }));

  app.post<{ Params: { id: string }; Body: AnswerBody }>(
    '/api/waits/:id/answer',
    {
      config: { rate: 'answer' },
      schema: {
        params: { type: 'object', required: ['id'], properties: { id: ID } },
        body: {
          type: 'object',
          required: ['decision'],
          additionalProperties: false,
          properties: {
            decision: { enum: [...ANSWER_DECISIONS] },
            message: { type: 'string', maxLength: ANSWER_TEXT_MAX },
            answers: { type: 'object', maxProperties: 20, additionalProperties: { type: 'string', maxLength: ANSWER_TEXT_MAX } },
            picks: {
              type: 'array',
              maxItems: 20,
              items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  options: { type: 'array', maxItems: OPTIONS_SHOWN, items: { type: 'integer', minimum: 0, maximum: OPTIONS_SHOWN - 1 } },
                  text: { type: 'string', maxLength: ANSWER_TEXT_MAX },
                },
              },
            },
          },
        },
      },
    },
    (req, reply) => {
      const result = ctx.waits.answer(req.params.id, req.body);
      if (!result.ok) return sendError(reply, result.status, result.code, result.message);
      return { ok: true, outcome: result.outcome };
    },
  );

  app.post<{ Body: OpenBody }>(
    '/api/terminals',
    {
      config: { rate: 'open' },
      schema: {
        body: {
          type: 'object',
          required: ['folderId', 'name', 'task'],
          additionalProperties: false,
          properties: {
            folderId: ID,
            subfolder: { type: 'string', maxLength: 300 },
            name: { type: 'string', maxLength: 80 },
            task: { type: 'string', maxLength: 8000 },
          },
        },
      },
    },
    async (req, reply) => {
      const result = await ctx.opener.open(req.body);
      if (!result.ok) return sendError(reply, result.status, result.code, result.message);
      return reply.code(202).send({ ok: true, id: result.id, name: result.name, folder: result.folder });
    },
  );
}
