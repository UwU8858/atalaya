// Fixed values shared by several modules (milliseconds unless the name says otherwise).

/** Server-sent events. */
export const SSE = Object.freeze({
  /** A comment line every 15 s keeps the connection open. */
  heartbeatMs: 15_000,
  /** How long the browser waits before reconnecting. */
  retryMs: 2_000,
  /** Events kept for clients that reconnect with Last-Event-ID. */
  bufferSize: 2_000,
});

/** Largest request body the server reads. */
export const BODY_MAX_BYTES = 256 * 1024;

/**
 * Long waits of the permission hook. Rule: the installed hook `timeout` rules; the hook client stops
 * 5 s earlier, and the server lets go of each wait 15 s before its client.
 */
export const HOOK_WAITS = Object.freeze({
  /** Installed `timeout` of the PermissionRequest hook, in seconds (2 hours). */
  hookTimeoutS: 7200,
  /** The server lets go of each wait this long before its client does. */
  serverMarginMs: 15_000,
  /** Heartbeat of a wait: 16 spaces every 15 s; the client gives up after 45 s without bytes. */
  heartbeatMs: 15_000,
  heartbeatBytes: 16,
  noBytesMs: 45_000,
  /** A saved answer that nobody collected expires after 10 minutes. */
  answerExpiresMs: 10 * 60_000,
});

/** The most one comparison run may spend (USD), unless --compare-budget-per-run says otherwise. */
export const DEFAULT_BUDGET_PER_RUN = 0.25;
export const MAX_BUDGET_PER_RUN = 50;
