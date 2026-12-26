// @ts-check
// What to tell the person when the server said no. No page needed here, so it can be tested on its own.

/**
 * The words for a refusal. Spanish comes from the code of the error (the server only writes English); English keeps the
 * server's own sentence, which is the most exact one. With no answer at all (status 0), or a code nobody knows, it is
 * `fallback`.
 * @param {string} lang 'en' or 'es'
 * @param {Record<string, string | ((said: string | null) => string)>} table words by error code, in `lang`
 * @param {{ status: number, body?: any }} result what `send` returned
 * @param {string} fallback
 * @returns {string}
 */
export function refusalText(lang, table, result, fallback) {
  if (result.status === 0) return fallback;
  const code = result.body?.error;
  const said = typeof result.body?.message === 'string' && result.body.message !== '' ? result.body.message : null;
  const known = typeof code === 'string' && Object.hasOwn(table, code) ? table[code] : undefined;
  const translated = typeof known === 'function' ? known(said) : known;
  return (lang === 'en' ? (said ?? translated) : translated) ?? fallback;
}
