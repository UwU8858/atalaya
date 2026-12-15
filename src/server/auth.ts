// Start key, session cookie and CSRF token. Everything lives in memory and dies with the process.
//
//  1. At start the server draws a random key (32 bytes). The CLI prints a link that carries it after
//     the `#`, which browsers never send in requests, logs or the Referer header.
//  2. The page exchanges the key ONCE (POST /api/session) for a session cookie (HttpOnly, SameSite=Strict)
//     and a CSRF token. After that the key is dead; to get in again, restart Atalaya.
//  3. Every other /api route needs the cookie; every route that changes something also needs the
//     CSRF token in a header.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const SESSION_COOKIE = 'atalaya_session';
export const CSRF_HEADER = 'x-atalaya-csrf';

export interface Session {
  /** Hash of the cookie value: the cookie itself is never stored. */
  readonly hash: string;
  readonly csrf: string;
}

function sha256(text: string): Buffer {
  return createHash('sha256').update(text, 'utf8').digest();
}

/** Compares two strings in constant time (by comparing their fixed-length hashes). */
export function sameSecret(a: string, b: string): boolean {
  return timingSafeEqual(sha256(a), sha256(b));
}

/**
 * A read-only token for the artifacts of ONE offer, derived from the session's CSRF token with HMAC. It goes in the
 * address of a frame (`?csrf=`), where it can leak (history, logs, a referrer); it is worth nothing anywhere else:
 * not for a change, not for another offer, and it does not reveal the session token.
 */
export function artifactReadToken(sessionCsrf: string, offerId: string): string {
  return createHmac('sha256', sessionCsrf).update(`atalaya-artifact-read:${offerId}`, 'utf8').digest('base64url');
}

/** Wrong start keys allowed per minute. Only wrong keys count: the right one is never locked out. */
export const WRONG_KEYS_PER_MINUTE = 10;

export class AuthStore {
  readonly #startKey: string;
  #keyUsed = false;
  #wrongKeys: number[] = [];
  readonly #sessions = new Map<string, Session>();

  constructor(startKey: string = randomBytes(32).toString('base64url')) {
    this.#startKey = startKey;
  }

  /** The key the CLI puts in the link. Only the CLI should read it. */
  get startKey(): string {
    return this.#startKey;
  }

  get keyUsed(): boolean {
    return this.#keyUsed;
  }

  /** Exchanges the start key for a session. The key works once; a wrong key never burns it. */
  redeem(candidate: string): { cookie: string; session: Session } | null {
    if (this.#keyUsed || !sameSecret(candidate, this.#startKey)) return null;
    this.#keyUsed = true;
    const cookie = randomBytes(32).toString('base64url');
    const session: Session = { hash: sha256(cookie).toString('hex'), csrf: randomBytes(32).toString('base64url') };
    this.#sessions.set(session.hash, session);
    return { cookie, session };
  }

  /**
   * Counts one wrong key. Returns false when the minute's allowance is already spent (answer 429, but the check
   * of the key itself was still made, so the right key goes through even then).
   */
  noteWrongKey(now: number): boolean {
    this.#wrongKeys = this.#wrongKeys.filter((t) => t > now - 60_000);
    if (this.#wrongKeys.length >= WRONG_KEYS_PER_MINUTE) return false;
    this.#wrongKeys.push(now);
    return true;
  }

  /** The session behind a cookie value, or null. */
  find(cookie: string | undefined): Session | null {
    if (cookie === undefined || cookie === '' || cookie.length > 256) return null;
    return this.#sessions.get(sha256(cookie).toString('hex')) ?? null;
  }

  end(hash: string): void {
    this.#sessions.delete(hash);
  }

  get activeSessions(): number {
    return this.#sessions.size;
  }
}
