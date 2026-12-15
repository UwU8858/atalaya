// Running the plugin (a stub `offer.py` that records how it was called), finding it, and the demo data.
import assert from 'node:assert/strict';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { parseArgs } from '../src/cli.ts';
import { createDemoCompare, DEMO_OFFER_ID } from '../src/compare/demo.ts';
import { checkPluginDir, findPlugin } from '../src/compare/plugin.ts';
import { CompareService, pluginActions } from '../src/compare/service.ts';
import { readOffers, readResult } from '../src/compare/store.ts';
import { resolveExecutable } from '../src/util/process.ts';
import { put } from './helpers/compare.ts';
import { tempDir } from './helpers/hooks.ts';

const hasPython = resolveExecutable('python3') !== null;

const STUB = `import json, os, sys, time
data = os.environ['CT_JOURNAL_DIR']
mode = open(os.path.join(data, 'mode.txt')).read().strip() if os.path.exists(os.path.join(data, 'mode.txt')) else ''
with open(os.path.join(data, 'argv.json'), 'w') as f:
    json.dump({'argv': sys.argv[1:], 'bin': os.environ.get('CT_CLAUDE_BIN'), 'key': os.environ.get('ANTHROPIC_API_KEY'), 'cwd': os.getcwd()}, f)
if mode == 'sleep':
    time.sleep(30)
sys.exit(int(mode.split(':')[1]) if mode.startswith('exit:') else 0)
`;

function stubPlugin(): { ctDir: string; dataDir: string } {
  const ctDir = tempDir('plugin');
  put(ctDir, 'scripts/offer.py', STUB);
  return { ctDir, dataDir: tempDir('plugin-data') };
}
const called = (dataDir: string): { argv: string[]; bin: string | null; key: string | null; cwd: string } => JSON.parse(readFileSync(path.join(dataDir, 'argv.json'), 'utf8')) as { argv: string[]; bin: string | null; key: string | null; cwd: string };

describe('finding the plugin', () => {
  it('--ct-dir must hold scripts/offer.py', () => {
    const { ctDir } = stubPlugin();
    assert.ok(checkPluginDir(ctDir) !== null);
    assert.equal(checkPluginDir(tempDir('not-plugin')), null);
    assert.equal(checkPluginDir('/no/such/place'), null);
    assert.equal(findPlugin(tempDir('home'), ctDir) !== null, true);
    assert.equal(findPlugin(tempDir('home'), tempDir('not-plugin')), null, 'an explicit folder that is wrong is not replaced by a guess');
  });
  it('without --ct-dir it uses the plugin Claude Code installed (list and cache)', () => {
    const { ctDir } = stubPlugin();
    const home = tempDir('home');
    put(home, '.claude/plugins/installed_plugins.json', JSON.stringify({ version: 2, plugins: { 'other@market': [{ installPath: tempDir('x') }], 'critical-thinking@critical-thinking-claude': [{ scope: 'user', installPath: ctDir }] } }));
    assert.equal(findPlugin(home, null), checkPluginDir(ctDir));
    const cached = tempDir('home');
    put(cached, '.claude/plugins/cache/critical-thinking-claude/critical-thinking/0.3.0/scripts/offer.py', STUB);
    assert.ok(findPlugin(cached, undefined)?.endsWith(path.join('critical-thinking', '0.3.0')));
  });
  it('when it is not installed: null (the card then explains how to install it)', () => {
    assert.equal(findPlugin(tempDir('home'), null), null);
    const broken = tempDir('home');
    put(broken, '.claude/plugins/installed_plugins.json', '{broken');
    assert.equal(findPlugin(broken, null), null);
  });
  it('--ct-dir is read by the command line and has to be absolute', () => {
    assert.equal((parseArgs(['--ct-dir', '/some/where']) as { ctDir: string }).ctDir, '/some/where');
    assert.equal((parseArgs(['--ct-dir=/some/where']) as { ctDir: string }).ctDir, '/some/where');
    assert.ok('error' in parseArgs(['--ct-dir', 'relative']));
    assert.ok('error' in parseArgs(['--ct-dir']));
  });
});

describe('running the plugin', { skip: !hasPython }, () => {
  it('calls offer.py with an argument list, no shell, and a clean environment', async () => {
    const { ctDir, dataDir } = stubPlugin();
    const saved = process.env.ANTHROPIC_API_KEY;
    process.env.ANTHROPIC_API_KEY = 'must-not-travel';
    try {
      const actions = pluginActions({ ctDir, dataDir, claudeBin: '/x/fake_claude' });
      const id = '20261215-101500-a1b2c3; touch pwned';
      assert.deepEqual(await actions.run(id), { ok: true });
      const seen = called(dataDir);
      assert.deepEqual(seen.argv, ['run', id, '--yes'], 'the id is one argument: no shell ever reads it');
      assert.equal(seen.bin, '/x/fake_claude');
      assert.equal(seen.key, null);
      assert.equal(seen.cwd, realpathSync(dataDir));
      assert.deepEqual(await actions.dismiss('20261215-101500-a1b2c3'), { ok: true });
      assert.deepEqual(called(dataDir).argv, ['dismiss', '20261215-101500-a1b2c3']);
    } finally {
      if (saved === undefined) delete process.env.ANTHROPIC_API_KEY;
      else process.env.ANTHROPIC_API_KEY = saved;
    }
  });
  it('turns the plugin exit codes into words', async () => {
    const { ctDir, dataDir } = stubPlugin();
    writeFileSync(path.join(dataDir, 'mode.txt'), 'exit:6');
    assert.match((await pluginActions({ ctDir, dataDir }).run('x')).error ?? '', /claude program/);
    writeFileSync(path.join(dataDir, 'mode.txt'), 'exit:5');
    assert.match((await pluginActions({ ctDir, dataDir }).run('x')).error ?? '', /budget/);
  });
  it('stops a run that takes too long', async () => {
    const { ctDir, dataDir } = stubPlugin();
    writeFileSync(path.join(dataDir, 'mode.txt'), 'sleep');
    const started = Date.now();
    const result = await pluginActions({ ctDir, dataDir, timeoutMs: 400 }).run('x');
    assert.equal(result.ok, false);
    assert.match(result.error ?? '', /too long/);
    assert.ok(Date.now() - started < 10_000, 'the process was killed, not waited for');
  });
  it('through the service: a finished run frees it for the next one', async () => {
    const { ctDir, dataDir } = stubPlugin();
    const id = '20261215-101500-a1b2c3';
    writeFileSync(path.join(dataDir, 'offers.jsonl'), `${JSON.stringify({ v: 1, type: 'offer', id, status: 'pending', created_at: '2026-12-15T10:15:00Z', task_kind: 'code' })}\n`);
    const service = new CompareService({ dataDir, actions: pluginActions({ ctDir, dataDir }), writable: true, publish: () => undefined });
    assert.deepEqual(service.run(id), { ok: true });
    assert.equal(service.run(id).ok, false, 'a second click while it runs is refused');
    for (let i = 0; i < 100 && service.busyId !== null; i++) await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(service.busyId, null);
    assert.deepEqual(called(dataDir).argv, ['run', id, '--yes']);
  });
});

describe('the demo data', () => {
  it('has a waiting design offer and two finished comparisons, one of design and one of code, and runs on pretend', async () => {
    const demo = createDemoCompare({ stepMs: 2 });
    try {
      const before = readOffers(demo.dataDir).offers;
      assert.equal(before.length, 3);
      assert.equal(before.find((o) => o.id === DEMO_OFFER_ID)?.status, 'pending');
      const done = before.filter((o) => o.status === 'done');
      const kinds = done.map((o) => (readResult(demo.dataDir, o.id) as { taskKind: string }).taskKind).sort();
      assert.deepEqual(kinds, ['code', 'design']);
      const code = readResult(demo.dataDir, done.find((o) => o.taskKind === 'code')?.id ?? '');
      assert.ok(!('error' in code));
      assert.ok(code.arms.every((a) => a.attempts.every((t) => t.diff !== null && t.tests !== null)));
      assert.ok('error' in readResult(demo.dataDir, DEMO_OFFER_ID));
      assert.deepEqual(await demo.actions.run(DEMO_OFFER_ID), { ok: true });
      const design = readResult(demo.dataDir, DEMO_OFFER_ID);
      assert.ok(!('error' in design));
      assert.equal(design.taskKind, 'design');
      assert.ok(design.arms.every((a) => a.attempts.length === 5 && a.attempts.every((t) => t.entry !== null)));
      assert.equal(design.simulated, true);
    } finally {
      demo.close();
    }
  });
  it('the demo pages carry no script', () => {
    const demo = createDemoCompare({ stepMs: 2 });
    try {
      const result = readResult(demo.dataDir, readOffers(demo.dataDir).offers.find((o) => o.taskKind === 'design' && o.status === 'done')?.id ?? '');
      assert.ok(!('error' in result));
      assert.ok(result.arms.flatMap((a) => a.attempts).every((t) => !t.scripts));
    } finally {
      demo.close();
    }
  });
});

