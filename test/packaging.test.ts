// What is published must run from node_modules, where Node will not run TypeScript. The end-to-end proof is
// `npm run check:pack` (it packs, installs the tarball and runs the CLI and the hook from it); these are the cheap
// invariants that keep it from breaking unnoticed.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const root = path.resolve(import.meta.dirname, '..');
const read = (file: string): string => readFileSync(path.join(root, file), 'utf8');
const pkg = JSON.parse(read('package.json')) as { files: string[]; scripts: Record<string, string> };

describe('packaging', () => {
  it('builds before packing, and the build also compiles the plugin', () => {
    assert.match(pkg.scripts.prepack ?? '', /npm run build/);
    assert.match(pkg.scripts.build ?? '', /tsconfig\.build\.json/);
    assert.match(pkg.scripts.build ?? '', /tsconfig\.plugin\.json/);
    assert.match(pkg.scripts.prepublishOnly ?? '', /check:pack/);
  });

  it('ships dist and the compiled plugin, never the plugin TypeScript', () => {
    assert.ok(pkg.files.includes('dist'));
    assert.ok(pkg.files.includes('plugin/hooks/client.js'));
    assert.ok(pkg.files.includes('plugin/hooks/protocol.js'));
    assert.ok(pkg.files.includes('SECURITY.md'));
    assert.ok(!pkg.files.some((f) => f === 'plugin' || f.endsWith('.ts')), 'a bare "plugin" would pack the .ts files too');
  });

  it('the guard script runs client.js when there is no client.ts (an installed package)', () => {
    const guard = read('plugin/hooks/run.sh');
    assert.match(guard, /client\.ts/);
    assert.match(guard, /client\.js/);
  });

  it('the release workflow can pass: it does not call a program its runner lacks, and still scans for secrets', () => {
    const release = read('.github/workflows/release.yml');
    // `npm run verify` ends in `scan:secrets`, which fails in CI without the gitleaks program: a tag would never publish.
    assert.match(pkg.scripts.verify ?? '', /scan:secrets/);
    assert.doesNotMatch(release, /^\s*run:.*npm run (?:verify|scan:secrets)/m);
    for (const step of ['typecheck', 'lint', 'test:coverage', 'scan', 'check:pack']) assert.match(release, new RegExp(`npm run ${step}(?![:\\w])`), step);
    const pin = /gitleaks\/gitleaks-action@[0-9a-f]{40}/;
    assert.equal(pin.exec(release)?.[0], pin.exec(read('.github/workflows/ci.yml'))?.[0], 'the same pinned scan as CI');
    assert.ok(release.indexOf('gitleaks-action') < release.indexOf('npm publish'), 'the scan runs before anything is published');
  });

  it('Dependabot waits 7 days too, like .npmrc', () => {
    assert.match(read('.npmrc'), /^min-release-age=7$/m);
    assert.match(read('.github/dependabot.yml'), /package-ecosystem: npm[\s\S]*cooldown:\n\s+default-days: 7\n/);
  });

  it('the compiled plugin is build output, not source', () => {
    assert.match(read('.gitignore'), /^plugin\/hooks\/\*\.js$/m);
    assert.match(read('tsconfig.plugin.json'), /plugin\/hooks\/client\.ts/);
  });
});
