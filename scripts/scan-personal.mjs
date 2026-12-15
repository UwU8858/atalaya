// Personal-data scan. Fails (exit 1) when the repository contains anything that looks personal:
//  - home-directory paths and user names (/home/..., C:\Users\..., /Users/...);
//  - the private words of the author's old environment, in code, docs and file names;
//  - e-mail addresses that are not example.com / example.org / example.net;
//  - real-looking session ids (uuids that are not obviously invented) and API keys or private keys.
//
// It scans every file git knows about (tracked, or untracked and not ignored). Outside a git
// repository it walks the folder. Binary files and node_modules are skipped.
//
// Usage: node scripts/scan-personal.mjs [--root <dir>]
//
// The private words are NOT written anywhere in this repository: scripts/private-words.json holds only their SHA-256
// hashes (of the lowercase word). Each word-like token of the text is hashed and looked up, so the list cannot be read
// back from the repository. (A short, common word can still be guessed from its hash: this hides a list, it is not
// encryption.) `--words <file>` uses another list; the tests use invented words.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const join = (...parts) => parts.join('');

const sha256 = (text) => createHash('sha256').update(text).digest('hex');

function loadWords(file) {
  const data = JSON.parse(readFileSync(file, 'utf8'));
  const words = Array.isArray(data.words) ? data.words : [];
  for (const w of words) {
    if (!/^[0-9a-f]{64}$/.test(w.sha256) || (w.match !== 'prefix' && w.match !== 'word') || (w.match === 'prefix' && !(Number.isInteger(w.length) && w.length >= 2))) {
      throw new Error(`scan-personal: bad entry in ${file}`);
    }
  }
  if (words.length === 0) throw new Error(`scan-personal: no words in ${file}`);
  return words;
}

/** The author's full name may appear (LICENSE, NOTICE, package.json, README credits). */
const AUTHOR = join('Santi', 'ago Guardado Cabral');

const PATH_RULES = [
  { id: 'home-path', re: /(?:\/home\/[^\s/'"`]+|\/Users\/[^\s/'"`]+|[A-Za-z]:\\+Users\\+[^\s\\'"`]+|\/mnt\/[a-z]\/Users\b)/ },
  // A bare "/home/" is not allowed either, even without a user name after it.
  { id: 'home-path', re: /\/home\/|C:\\+Users\\/ },
];

const EMAIL_RE = /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/g;
const ALLOWED_EMAIL_DOMAINS = new Set(['example.com', 'example.org', 'example.net']);

const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
/** A uuid with 4 or fewer distinct hex digits is obviously invented (11111111-1111-4111-8111-...). */
const FAKE_UUID_MAX_DISTINCT = 4;

const SECRET_RULES = [
  { id: 'secret', re: /\bsk-ant-[A-Za-z0-9_-]{8,}/ },
  { id: 'secret', re: /\bsk-(?:proj-|live_|test_)?[A-Za-z0-9_-]{20,}/ },
  { id: 'secret', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/ },
  { id: 'secret', re: /\bgithub_pat_[A-Za-z0-9_]{20,}/ },
  { id: 'secret', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/ },
  { id: 'secret', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { id: 'secret', re: /\bAIza[0-9A-Za-z_-]{30,}/ },
  { id: 'secret', re: /\b(?:rk|pk|sk|whsec)_(?:live|test)_[A-Za-z0-9]{10,}/ },
  { id: 'secret', re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
  { id: 'secret', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { id: 'secret', re: /\b(?:password|passwd|token|secret|api[_-]?key|apikey)\b["']?\s*[:=]\s*["'][A-Za-z0-9_\-+/=.]{12,}["']/i },
];

/** Files that are never scanned. */
const SKIP_FILES = new Set(['scripts/scan-personal.mjs', 'test/scan-personal.test.ts']);

/**
 * A line may exempt ONE rule with a trailing comment: `// scan-personal-allow: secret (reason)`. Only the named rule
 * is exempt, only on that line, and the reason in parentheses is required (a comment without one exempts nothing).
 */
const ALLOW_RE = /scan-personal-allow:\s*([a-z-]+)\s*\(([^)]*\S[^)]*)\)\s*$/;
/** Generated files: only paths, e-mails and secrets are checked (their hashes can look like words). */
const GENERATED_FILES = new Set(['package-lock.json']);
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'coverage']);

const wordsIndex = process.argv.indexOf('--words');
const PRIVATE = loadWords(wordsIndex !== -1 && process.argv[wordsIndex + 1] ? path.resolve(process.argv[wordsIndex + 1]) : path.join(import.meta.dirname, 'private-words.json'));

/** The rules (ids) whose private words appear in `text`, by hash. Tokens are runs of letters, compared in lowercase. */
function privateHits(text) {
  const hits = new Set();
  for (const token of text.toLowerCase().match(/[a-z]+/g) ?? []) {
    for (const w of PRIVATE) {
      if (w.match === 'word') {
        if (token.length >= 2 && sha256(token) === w.sha256) hits.add(w.rule);
      } else if (token.length >= w.length && sha256(token.slice(0, w.length)) === w.sha256 && (w.notNext === undefined || token[w.length] !== w.notNext)) {
        hits.add(w.rule);
      }
    }
  }
  return hits;
}

const rootIndex = process.argv.indexOf('--root');
const root = path.resolve(rootIndex !== -1 && process.argv[rootIndex + 1] ? process.argv[rootIndex + 1] : path.join(import.meta.dirname, '..'));

function listFiles() {
  try {
    const out = execFileSync('git', ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 64 * 1024 * 1024,
    });
    return out.split('\0').filter((name) => name !== '');
  } catch {
    return walk(root, '');
  }
}

function walk(base, relative) {
  const found = [];
  for (const entry of readdirSync(path.join(base, relative), { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const next = relative === '' ? entry.name : `${relative}/${entry.name}`;
    if (entry.isDirectory()) found.push(...walk(base, next));
    else if (entry.isFile()) found.push(next);
  }
  return found;
}

const findings = [];

function reportFinding(file, line, rule, text) {
  const excerpt = text.trim().slice(0, 100);
  findings.push(`${file}:${String(line)}: [${rule}] ${excerpt}`);
}

function scanLine(file, number, rawLine, generated) {
  const allowed = ALLOW_RE.exec(rawLine)?.[1];
  const report = (f, n, rule, t) => {
    if (rule !== allowed) reportFinding(f, n, rule, t);
  };
  const line = rawLine.split(AUTHOR).join('');
  for (const { id, re } of PATH_RULES) {
    if (re.test(line)) {
      report(file, number, id, rawLine);
      break;
    }
  }
  if (!generated) {
    for (const id of privateHits(line)) report(file, number, id, '(private word)');
  }
  for (const match of line.matchAll(EMAIL_RE)) {
    const domain = (match[1] ?? '').toLowerCase();
    if (!ALLOWED_EMAIL_DOMAINS.has(domain)) report(file, number, 'email', match[0]);
  }
  if (!generated) {
    for (const match of line.matchAll(UUID_RE)) {
      const distinct = new Set(match[0].replaceAll('-', '').toLowerCase()).size;
      if (distinct > FAKE_UUID_MAX_DISTINCT) report(file, number, 'session-id', match[0]);
    }
  }
  for (const { id, re } of SECRET_RULES) {
    if (re.test(line)) {
      report(file, number, id, rawLine);
      break;
    }
  }
}

let scanned = 0;
for (const file of listFiles()) {
  if (SKIP_FILES.has(file)) continue;
  const full = path.join(root, file);
  let size;
  try {
    const info = statSync(full);
    if (!info.isFile()) continue;
    size = info.size;
  } catch {
    continue; // deleted but still listed
  }
  // File names are checked like text.
  scanLine(file, 0, file, false);
  if (size > 5 * 1024 * 1024) continue;
  const data = readFileSync(full);
  if (data.includes(0)) continue; // binary
  scanned++;
  const generated = GENERATED_FILES.has(file);
  data
    .toString('utf8')
    .split(/\r?\n/)
    .forEach((line, index) => {
      scanLine(file, index + 1, line, generated);
    });
}

if (findings.length > 0) {
  console.error(findings.join('\n'));
  console.error(`\nscan-personal: ${String(findings.length)} finding(s) in ${String(scanned)} file(s).`);
  process.exit(1);
}
console.log(`scan-personal: 0 findings in ${String(scanned)} file(s).`);
