// Error replies: {"error":"<code>","message":"<plain English>"}. The UI translates by code.
import type { FastifyReply } from 'fastify';
import type { ApiError } from '../shared/api.ts';

export function sendError(reply: FastifyReply, status: number, code: string, message: string): FastifyReply {
  const body: ApiError = { error: code, message };
  return reply.code(status).type('application/json; charset=utf-8').send(body);
}

export const MESSAGES = Object.freeze({
  remote: 'Requests are only accepted from this same computer.',
  host: 'This host name is not allowed.',
  origin: 'The request does not come from the Atalaya window.',
  secFetchSite: 'The request comes from another site.',
  contentType: 'Only JSON is accepted.',
  path: 'That address is not valid.',
  options: 'Atalaya does not accept cross-site requests.',
  noSession: 'Open Atalaya from the link the command printed.',
  badKey: 'That start key is not valid or was already used.',
  csrf: 'The page token is missing or wrong. Reload the page.',
  rate: 'Too many requests. Wait a minute.',
  notFound: 'Not found.',
  internal: 'Something failed inside Atalaya. Your terminals keep working as usual.',
});
