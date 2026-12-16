// @ts-check
import { TEXT } from './text.js';

export const WAITING = new Set(['needs_permission', 'asking', 'plan_pending', 'waits_in_terminal']);
export const COMPACT = new Set(['ready', 'stopped', 'unknown']);
export const RANK = { needs_permission: 0, asking: 0, plan_pending: 0, waits_in_terminal: 0, working: 1, failed: 2, ready: 3, unknown: 4, stopped: 5 };
export const NARROW = '(max-width: 1080px)';

/** @typedef {import('../../src/shared/api.ts').TerminalView} TerminalView */
/** @typedef {import('../../src/shared/api.ts').HistorySegment} HistorySegment */
/** @typedef {import('../../src/shared/waits.ts').WaitView} WaitView */
/** @typedef {import('../../src/shared/flow.ts').FlowNode} FlowNode */

/** @type {Map<string, TerminalView>} */
export const terminals = new Map();
/** @type {Map<string, FlowNode[]>} */
export const flows = new Map();
/** @type {Map<string, HistorySegment[]>} */
export const lanes = new Map();
/** @type {Map<string, WaitView>} */
export const waits = new Map();
/** Terminals that cannot be answered from here (their Node is too old): session id -> the notice. */
export const notices = /** @type {Map<string, import('../../src/shared/api.ts').NodeNotice>} */ (new Map());
/** Waits answered from this page: id -> 'sent' | 'demo:<decision>'. */
export const answered = /** @type {Map<string, string>} */ (new Map());
/** Wait elements, kept while the wait is open so what you type survives the live updates. */
export const waitEls = /** @type {Map<string, HTMLElement>} */ (new Map());
/** The CSRF token: handed out only by the key exchange and kept in this tab's sessionStorage (never in a cookie). */
/** @type {{ csrf: string, can: { answer: boolean, open: boolean }, folders: { id: string, name: string }[], selected: string | null, health: string, demo: boolean, conn: string, lang: 'en' | 'es', theme: 'light' | 'dark' }} */
export const ui = {
  csrf: readCsrf(),
  can: { answer: false, open: false },
  folders: [],
  selected: null,
  health: 'starting',
  demo: false,
  /** connecting | live | reconnecting | down | stopped | nosession | usedlink */
  conn: 'connecting',
  lang: pickLanguage(),
  theme: pickTheme(),
};

export function pickLanguage() {
  const saved = readSaved('atalaya-lang');
  if (saved === 'en' || saved === 'es') return saved;
  const asked = (navigator.languages ?? [navigator.language ?? 'en']).find((l) => /^(en|es)\b/i.test(l)) ?? 'en';
  return asked.toLowerCase().startsWith('es') ? 'es' : 'en';
}

export function pickTheme() {
  const saved = readSaved('atalaya-theme');
  if (saved === 'light' || saved === 'dark') return saved;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function readSaved(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function save(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private windows may refuse: the choice still holds for this visit.
  }
}

export const T = () => TEXT[ui.lang];

/** POST JSON with the CSRF token; returns { ok, status, body } (status 0 when the server did not answer). */
export function readCsrf() {
  try {
    return sessionStorage.getItem('atalaya-csrf') ?? '';
  } catch {
    return '';
  }
}
