// What Atalaya adds to the Fastify types: the rate group of a route, and the session and rejection
// reason of every request.
import type { RejectionKind } from './security.ts';

export type RateGroup = 'answer' | 'open' | 'compare';

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Routes in a rate group are limited per minute. */
    rate?: RateGroup;
    /** Public routes need no session cookie (the page shell, health and the key exchange). */
    public?: true;
    /** The event stream demands Sec-Fetch-Site: same-origin exactly. */
    sse?: true;
    /** Artifacts of a comparison: served to a sandboxed frame, so the CSRF token may travel in the query. Own CSP. */
    artifact?: true;
  }

  interface FastifyRequest {
    /** Hash of the session cookie that authenticated this request. */
    sessionHash: string | null;
    rejection: RejectionKind | null;
  }
}

export {};
