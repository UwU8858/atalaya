// Session identifiers.

/** The 8 hexadecimal characters `claude agents` uses to name a background session. */
export const ID8_PATTERN = /^[0-9a-f]{8}$/;

/**
 * Claude Code sessionId: a lowercase uuid (8-4-4-4-12).
 * Deliberately strict: a malformed id never reaches an action.
 */
export const SESSION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isId8(value: unknown): value is string {
  return typeof value === 'string' && ID8_PATTERN.test(value);
}

export function isSessionId(value: unknown): value is string {
  return typeof value === 'string' && SESSION_ID_PATTERN.test(value);
}
