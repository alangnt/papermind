import { afterEach, describe, expect, it } from 'vitest';
import type { ViteUserConfigFnObject } from 'vitest/config';

import defineVitestConfig from '../vitest.config.mjs';

const FAKE_URI = 'mongodb://example.invalid:27017';
const DB_SUITES = '**/*.db.test.ts';

/**
 * The config writes these to process.env, because globalSetup runs in the
 * config's own process and reads them from there. Each case puts them back.
 */
const TOUCHED = ['MONGODB_URI', 'MONGODB_NAME'] as const;
const saved = Object.fromEntries(TOUCHED.map((key) => [key, process.env[key]]));

afterEach(() => {
  for (const key of TOUCHED) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

/** Resolves the config as vitest would, with `uri` standing in for the shell's MONGODB_URI. */
function resolve(mode: string, uri: string) {
  process.env.MONGODB_URI = uri;
  const config = (defineVitestConfig as ViteUserConfigFnObject)({ mode, command: 'serve' });
  return { test: config.test!, globalSetupUri: process.env.MONGODB_URI };
}

describe('vitest config', () => {
  it('keeps unit mode off the network even when credentials are present', () => {
    const { test, globalSetupUri } = resolve('unit', FAKE_URI);

    expect(test.exclude).toContain(DB_SUITES);
    // globalSetup drops the scratch database whenever it sees a URI.
    expect(globalSetupUri).toBeUndefined();
    expect(test.env).not.toHaveProperty('MONGODB_URI');
    expect(test.env).toHaveProperty('MONGODB_NAME', 'papermind_test');
  });

  it('runs the database suites in a full run when credentials are present', () => {
    const { test, globalSetupUri } = resolve('test', FAKE_URI);

    expect(test.exclude).not.toContain(DB_SUITES);
    expect(globalSetupUri).toBe(FAKE_URI);
    expect(test.env).toHaveProperty('MONGODB_URI', FAKE_URI);
  });

  it('leaves the database suites out of a full run without credentials', () => {
    const { test, globalSetupUri } = resolve('test', '');

    expect(test.exclude).toContain(DB_SUITES);
    expect(globalSetupUri).toBeUndefined();
  });
});
