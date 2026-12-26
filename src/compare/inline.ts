// An artifact page may link a stylesheet or an image next to it. The page runs inside a sandboxed frame with no
// origin, which sends no cookie, so those links could never be fetched (and they must not be: no sub-request may reach
// Atalaya). So the server pastes them in: a linked stylesheet becomes a <style> and an image becomes a data: URI, but
// only when it is a plain relative path to another artifact of the same run that passes every check of a served file.
import path from 'node:path';
import { ARTIFACT_TYPES, isServableArtifact } from './store.ts';
import { readBoundedSafe, resolveInside } from './safe-path.ts';

const MAX_PART = 400 * 1024;
const MAX_TOTAL = 1_500_000;

/** At most this many <link> and this many <img> of one page are looked at; the rest stay as they are. */
const MAX_TAGS = 200;
// A tag ends at its ">" and never holds a "<", and is at most this long. Without both limits a page made of "<link "
// repeated (no ">" anywhere) made the search start over from every one of them: seconds of a frozen server per megabyte.
const LINK_TAG = /<link\b[^<>]{0,4000}>/gi;
const IMG_TAG = /<img\b[^<>]{0,4000}>/gi;

type Part = { rel: string; bytes: Buffer } | null;
/** What one request already knows about a path: its bytes, that it cannot be used (null), or that it is bigger than `over`. */
type Known = Part | { over: number };

/** Reads a linked file once per request (`cache`), never more than `limit` bytes: the budget is checked before reading. */
function readPart(root: string, from: string, link: string, limit: number, cache: Map<string, Known>): Part {
  if (/^[A-Za-z][A-Za-z0-9+.-]*:|^[/#?]|[?#\\]/.test(link)) return null;
  const rel = path.posix.normalize(path.posix.join(path.posix.dirname(from), link));
  if (!isServableArtifact(rel)) return null;
  const known = cache.get(rel);
  if (known === null) return null;
  if (known !== undefined) {
    if ('over' in known) {
      if (limit <= known.over) return null;
    } else return known.bytes.length <= limit ? known : null;
  }
  const cap = Math.min(MAX_PART, limit);
  if (cap <= 0) return null;
  const file = resolveInside(root, rel);
  const read = file === null ? null : readBoundedSafe(file, cap);
  if (read === null) {
    cache.set(rel, null);
    return null;
  }
  if (read.truncated) {
    cache.set(rel, cap >= MAX_PART ? null : { over: cap });
    return null;
  }
  const part = { rel, bytes: read.bytes };
  cache.set(rel, part);
  return part;
}

export function inlineLinked(html: string, root: string, from: string): string {
  let budget = MAX_TOTAL;
  const cache = new Map<string, Known>();
  let links = 0;
  let images = 0;
  const attr = (tag: string, name: string): string | null => {
    const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag);
    return match === null ? null : (match[1] ?? match[2] ?? null);
  };
  const withStyles = html.replace(LINK_TAG, (tag) => {
    if (++links > MAX_TAGS || attr(tag, 'rel')?.toLowerCase() !== 'stylesheet') return tag;
    const href = attr(tag, 'href');
    const part = href === null ? null : readPart(root, from, href, budget, cache);
    if (part === null || !part.rel.endsWith('.css') || budget < part.bytes.length) return tag;
    budget -= part.bytes.length;
    return `<style>${part.bytes.toString('utf8').replace(/<\/style/gi, '<\\/style')}</style>`;
  });
  return withStyles.replace(IMG_TAG, (tag) => {
    if (++images > MAX_TAGS) return tag;
    const src = attr(tag, 'src');
    const part = src === null ? null : readPart(root, from, src, budget, cache);
    const type = part === null ? undefined : ARTIFACT_TYPES[path.posix.extname(part.rel).toLowerCase()];
    if (part === null || type === undefined || type.startsWith('text/') || budget < part.bytes.length) return tag;
    budget -= part.bytes.length;
    const uri = `data:${type};base64,${part.bytes.toString('base64')}`;
    return tag.replace(/\bsrc\s*=\s*(?:"[^"]*"|'[^']*')/i, `src="${uri}"`);
  });
}
