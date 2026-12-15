// An artifact page may link a stylesheet or an image next to it. The page runs inside a sandboxed frame with no
// origin, which sends no cookie, so those links could never be fetched (and they must not be: no sub-request may reach
// Atalaya). So the server pastes them in: a linked stylesheet becomes a <style> and an image becomes a data: URI, but
// only when it is a plain relative path to another artifact of the same run that passes every check of a served file.
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { ARTIFACT_TYPES, isServableArtifact } from './store.ts';
import { resolveInside } from './safe-path.ts';

const MAX_PART = 400 * 1024;
const MAX_TOTAL = 1_500_000;

function readPart(root: string, from: string, link: string): { rel: string; bytes: Buffer } | null {
  if (/^[A-Za-z][A-Za-z0-9+.-]*:|^[/#?]|[?#\\]/.test(link)) return null;
  const rel = path.posix.normalize(path.posix.join(path.posix.dirname(from), link));
  if (!isServableArtifact(rel)) return null;
  const file = resolveInside(root, rel);
  if (file === null) return null;
  try {
    if (statSync(file).size > MAX_PART) return null;
    return { rel, bytes: readFileSync(file) };
  } catch {
    return null;
  }
}

export function inlineLinked(html: string, root: string, from: string): string {
  let budget = MAX_TOTAL;
  const attr = (tag: string, name: string): string | null => {
    const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag);
    return match === null ? null : (match[1] ?? match[2] ?? null);
  };
  const withStyles = html.replace(/<link\b[^>]*>/gi, (tag) => {
    if (attr(tag, 'rel')?.toLowerCase() !== 'stylesheet') return tag;
    const href = attr(tag, 'href');
    const part = href === null ? null : readPart(root, from, href);
    if (part === null || !part.rel.endsWith('.css') || budget < part.bytes.length) return tag;
    budget -= part.bytes.length;
    return `<style>${part.bytes.toString('utf8').replace(/<\/style/gi, '<\\/style')}</style>`;
  });
  return withStyles.replace(/<img\b[^>]*>/gi, (tag) => {
    const src = attr(tag, 'src');
    const part = src === null ? null : readPart(root, from, src);
    const type = part === null ? undefined : ARTIFACT_TYPES[path.posix.extname(part.rel).toLowerCase()];
    if (part === null || type === undefined || type.startsWith('text/') || budget < part.bytes.length) return tag;
    budget -= part.bytes.length;
    const uri = `data:${type};base64,${part.bytes.toString('base64')}`;
    return tag.replace(/\bsrc\s*=\s*(?:"[^"]*"|'[^']*')/i, `src="${uri}"`);
  });
}
