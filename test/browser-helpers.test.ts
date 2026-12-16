// The browser tests can be pointed at a Chromium of the person's choice with an environment variable.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { launchOptions } from './browser/helpers.ts';

describe('which Chromium the browser tests launch', () => {
  it('Playwright\'s own when the variable is not set (or empty)', () => {
    assert.deepEqual(launchOptions({}), {});
    assert.deepEqual(launchOptions({ PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: '' }), {});
  });
  it('the file named by PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH', () => {
    assert.deepEqual(launchOptions({ PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: '/opt/chromium/chrome' }), { executablePath: '/opt/chromium/chrome' });
  });
});
