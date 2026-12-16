// @ts-check
import { ui } from './state.js';

export function saveCsrf(token) {
  ui.csrf = token;
  try {
    sessionStorage.setItem('atalaya-csrf', token);
  } catch {
    // Without sessionStorage the token lives in memory only: a reload then needs the link again.
  }
}

/** GET with the CSRF token: the cookie alone proves nothing (the browser sends it to every localhost port). */
export function get(path) {
  return fetch(path, { headers: { 'X-Atalaya-CSRF': ui.csrf } });
}

export async function send(path, payload) {
  try {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Atalaya-CSRF': ui.csrf },
      body: JSON.stringify(payload),
    });
    const body = await response.json().catch(() => ({}));
    return { ok: response.ok, status: response.status, body };
  } catch {
    return { ok: false, status: 0, body: {} };
  }
}
