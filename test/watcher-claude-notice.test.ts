// The warning at start: Claude Code missing, its version unreadable, or older than the one Atalaya was tried with.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { claudeNotice, TESTED_CLAUDE_VERSION } from '../src/watcher/claude.ts';

const fake = (executable: string | null, version: string | null): Parameters<typeof claudeNotice>[0] => ({ executable, version: () => Promise.resolve(version) });

describe('the warning about Claude Code at start', () => {
  it('says so when there is no claude', async () => {
    assert.match((await claudeNotice(fake(null, null))) ?? '', /not found.*--demo/);
  });
  it('says so when the version cannot be read, and names the tested one', async () => {
    assert.match((await claudeNotice(fake('/bin/claude', null))) ?? '', new RegExp(`Could not read the version.*${TESTED_CLAUDE_VERSION}`));
  });
  it('says so when it is older than the tested one', async () => {
    assert.match((await claudeNotice(fake('/bin/claude', '2.1.346'))) ?? '', /2\.1\.346 is older than 2\.1\.347/);
    assert.match((await claudeNotice(fake('/bin/claude', '2.0.900'))) ?? '', /older/);
    assert.match((await claudeNotice(fake('/bin/claude', '1.9.999'))) ?? '', /older/);
  });
  it('is silent for the tested version and for newer ones', async () => {
    for (const v of [TESTED_CLAUDE_VERSION, '2.1.348', '2.2.0', '3.0.0', '2.1.1000']) assert.equal(await claudeNotice(fake('/bin/claude', v)), null, v);
  });
});
