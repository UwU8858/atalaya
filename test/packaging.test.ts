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

  it('the compiled plugin is build output, not source', () => {
    assert.match(read('.gitignore'), /^plugin\/hooks\/\*\.js$/m);
    assert.match(read('tsconfig.plugin.json'), /plugin\/hooks\/client\.ts/);
  });
});
