// How much of web/ the browser tests ran. The tests record V8's coverage of every page (test/browser/helpers.ts) into a
// file with one line per page; this adds them up per file (a character counts when ANY test ran it) and enforces a minimum.
//   node scripts/web-coverage.mjs <recorded file> [--min <percent>]
import { existsSync, readFileSync } from 'node:fs';

/** Which characters of `source` ran, from the function and block ranges V8 reports (an inner range overrides an outer one). */
function usedMask(source, functions) {
  const used = new Uint8Array(source.length);
  const ranges = functions.flatMap((fn) => fn.ranges).sort((a, b) => b.endOffset - b.startOffset - (a.endOffset - a.startOffset));
  for (const r of ranges) used.fill(r.count > 0 ? 1 : 0, r.startOffset, Math.min(r.endOffset, source.length));
  return used;
}

export function summarize(file, min) {
  if (!existsSync(file)) {
    console.error('web coverage: nothing was recorded');
    return 1;
  }
  const perFile = new Map();
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (line.trim() === '') continue;
    for (const entry of JSON.parse(line)) {
      const url = new URL(entry.url);
      if (!/\.js$/.test(url.pathname)) continue;
      const mask = usedMask(entry.source, entry.functions);
      const known = perFile.get(url.pathname);
      if (known === undefined) perFile.set(url.pathname, { source: entry.source, mask });
      else for (let i = 0; i < mask.length && i < known.mask.length; i++) known.mask[i] ||= mask[i];
    }
  }
  let all = 0;
  let ran = 0;
  console.log('web coverage (characters of each script that some browser test ran):');
  for (const [name, { source, mask }] of [...perFile].sort()) {
    // Blank space and comments do not count.
    let total = 0;
    let hit = 0;
    for (let i = 0; i < source.length; i++) {
      if (/\s/.test(source[i])) continue;
      total++;
      hit += mask[i];
    }
    all += total;
    ran += hit;
    console.log(`  ${name.padEnd(28)} ${((100 * hit) / Math.max(1, total)).toFixed(1).padStart(5)} %`);
  }
  const percent = (100 * ran) / Math.max(1, all);
  console.log(`  ${'all'.padEnd(28)} ${percent.toFixed(1).padStart(5)} %  (minimum ${String(min)} %)`);
  return percent >= min ? 0 : 1;
}

if (import.meta.filename === process.argv[1]) {
  const at = process.argv.indexOf('--min');
  process.exit(summarize(process.argv[2] ?? '', at < 0 ? 0 : Number(process.argv[at + 1])));
}
