// Finding the critical-thinking plugin: its scripts are what runs a comparison, so Atalaya only needs the folder that
// holds `scripts/offer.py`. It comes from `--ct-dir`, or from the plugins Claude Code installed.
import { realpathSync, statSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { readBoundedSafe, readWholeSafe } from './safe-path.ts';

const PLUGIN_NAME = 'critical-thinking';

/** The folder if it looks like the plugin (it has scripts/offer.py), as a real path; otherwise null. */
export function checkPluginDir(dir: string): string | null {
  try {
    const real = realpathSync(dir);
    return statSync(path.join(real, 'scripts', 'offer.py')).isFile() ? real : null;
  } catch {
    return null;
  }
}

/** Does this plugin's offer.py take --budget-per-run (critical-thinking 0.3.1 and later)? Older ones are run without a cap. */
export function acceptsBudget(ctDir: string): boolean {
  const read = readBoundedSafe(path.join(ctDir, 'scripts', 'offer.py'), 256 * 1024);
  return read !== null && read.bytes.toString('utf8').includes('--budget-per-run');
}

/** Marketplace of the repository UwU8858/critical-thinking-claude (its marketplace.json names it so). Any other is refused. */
export const EXPECTED_MARKETPLACE = 'critical-thinking-claude';
const MAX_LIST_BYTES = 1024 * 1024;

/** Compares versions as numbers (0.10.0 is newer than 0.9.0). Parts that are not numbers sort lowest; a tie falls back to text. */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string): number[] => v.split(/[.+-]/).map((x) => (/^\d{1,9}$/.test(x) ? Number(x) : -1));
  const [pa, pb] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

interface Installed {
  readonly dir: string;
  readonly marketplace: string;
}

function installedPaths(home: string): Installed[] {
  const found: Installed[] = [];
  try {
    const raw = readWholeSafe(path.join(home, '.claude', 'plugins', 'installed_plugins.json'), MAX_LIST_BYTES);
    const data = JSON.parse(raw?.toString('utf8') ?? '') as { plugins?: unknown };
    if (typeof data.plugins === 'object' && data.plugins !== null) {
      for (const [key, entries] of Object.entries(data.plugins)) {
        const [name, marketplace = ''] = key.split('@');
        if (name !== PLUGIN_NAME || !Array.isArray(entries)) continue;
        for (const entry of entries as unknown[]) {
          const install = (entry as { installPath?: unknown } | null)?.installPath;
          if (typeof install === 'string' && path.isAbsolute(install)) found.push({ dir: install, marketplace });
        }
      }
    }
  } catch {
    // no list, or not readable: the cache folder below may still have it
  }
  // The cache layout: plugins/cache/<marketplace>/<plugin>/<version>
  try {
    const cache = path.join(home, '.claude', 'plugins', 'cache');
    for (const marketplace of readdirSync(cache)) {
      let versions: string[] = [];
      try {
        versions = readdirSync(path.join(cache, marketplace, PLUGIN_NAME));
      } catch {
        continue;
      }
      for (const version of versions.sort(compareVersions).reverse()) found.push({ dir: path.join(cache, marketplace, PLUGIN_NAME, version), marketplace });
    }
  } catch {
    // no cache folder
  }
  return found;
}

/** The repository the expected marketplace must come from, as Claude Code recorded it when the marketplace was added. */
export const EXPECTED_REPO = 'UwU8858/critical-thinking-claude';

/**
 * Where Claude Code says a marketplace was added from: "owner/repo" on GitHub, or null when it is not listed, the list is
 * not readable or it came from somewhere else (a folder, another host). Read from `known_marketplaces.json`.
 */
export function marketplaceRepo(home: string, marketplace: string): string | null {
  try {
    const raw = readWholeSafe(path.join(home, '.claude', 'plugins', 'known_marketplaces.json'), MAX_LIST_BYTES);
    const data = JSON.parse(raw?.toString('utf8') ?? '') as Record<string, unknown> | null;
    if (typeof data !== 'object' || data === null || !Object.hasOwn(data, marketplace)) return null;
    const source = (data[marketplace] as { source?: unknown } | null)?.source as { source?: unknown; repo?: unknown; url?: unknown } | null | undefined;
    if (typeof source !== 'object' || source === null) return null;
    if (source.source === 'github' && typeof source.repo === 'string') return source.repo;
    if (typeof source.url === 'string') {
      const match = /^(?:https:\/\/github\.com\/|git@github\.com:)([A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}?)(?:\.git)?\/?$/.exec(source.url);
      return match?.[1] ?? null;
    }
    return null;
  } catch {
    return null;
  }
}

/** The name alone proves nothing (anybody can call a marketplace that): the repository it was added from must be the one. */
function isExpected(home: string, marketplace: string): boolean {
  return marketplace === EXPECTED_MARKETPLACE && marketplaceRepo(home, marketplace)?.toLowerCase() === EXPECTED_REPO.toLowerCase();
}

/**
 * Marketplaces that hold a plugin called critical-thinking which looks usable but is refused: any other marketplace, and
 * one with the expected NAME that was not added from the expected repository (it is listed with where it came from).
 */
export function refusedPlugins(home: string): string[] {
  const others = installedPaths(home).filter((c) => !isExpected(home, c.marketplace) && checkPluginDir(c.dir) !== null);
  return [...new Set(others.map((c) => (c.marketplace === EXPECTED_MARKETPLACE ? `${c.marketplace} (added from ${marketplaceRepo(home, c.marketplace) ?? 'an unknown place'})` : c.marketplace)))];
}

/**
 * The plugin's folder: `explicit` (from --ct-dir) if it is valid, else the installed one from the expected marketplace,
 * added from the expected repository (its scripts run with --yes, so a plugin of the same name from anywhere else is
 * never used), else null.
 */
export function findPlugin(home: string, explicit: string | null | undefined): string | null {
  if (explicit !== null && explicit !== undefined) return checkPluginDir(explicit);
  if (!isExpected(home, EXPECTED_MARKETPLACE)) return null;
  for (const candidate of installedPaths(home)) {
    if (candidate.marketplace !== EXPECTED_MARKETPLACE) continue;
    const ok = checkPluginDir(candidate.dir);
    if (ok !== null) return ok;
  }
  return null;
}
