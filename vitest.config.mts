import { configDefaults, defineConfig } from 'vitest/config';
import { loadEnv } from 'vite';

/**
 * Database-backed tests run against a scratch database on the same Atlas
 * cluster, never the application one. The name is fixed here rather than read
 * from the environment so a stray MONGODB_NAME cannot point a test run at real
 * data; tests/globalSetup.ts refuses to run if this ever matches.
 */
const TEST_DATABASE = 'papermind_test';

export default defineConfig(({ mode }) => {
  // '' as the prefix loads every var, not just VITE_-prefixed ones, and picks
  // up .env.local the same way `next dev` does. Shell variables override the
  // file, so `MONGODB_URI= vitest` also counts as having no credentials. The
  // mode is passed explicitly so `--mode unit` reads the same files as a full run.
  const env = loadEnv('test', process.cwd(), '');

  // `--mode unit` (bun run test:unit, and so the pre-commit hook) must never
  // touch the network, even on a machine whose .env.local has credentials.
  // Leaving the *.db.test.ts files out is not enough: globalSetup drops the
  // scratch database whenever it sees a connection string, so the string has
  // to be withheld from it — and from the workers — as well.
  const useDatabase = mode !== 'unit' && Boolean(env.MONGODB_URI);
  const { MONGODB_URI, ...envWithoutDatabase } = env;

  // `test.env` below reaches the test workers but not globalSetup, which runs
  // in this process — so the scratch database name and the connection string
  // have to be put here too, or the teardown and its safety check see nothing.
  if (useDatabase) process.env.MONGODB_URI = MONGODB_URI;
  else delete process.env.MONGODB_URI;
  process.env.MONGODB_NAME = TEST_DATABASE;

  return {
    // Vite resolves the @/* alias from tsconfig natively now, so no plugin.
    resolve: { tsconfigPaths: true },
    test: {
      environment: 'node',
      globalSetup: './tests/globalSetup.ts',
      env: { ...(useDatabase ? env : envWithoutDatabase), MONGODB_NAME: TEST_DATABASE },
      // The DB-backed suites share one scratch database, so they must not
      // interleave; the pure suites are unaffected by this.
      fileParallelism: false,
      include: ['tests/**/*.test.ts'],
      // lib/mongodb throws at import when MONGODB_URI is missing, so a
      // *.db.test.ts file cannot skip itself — it has to be left uncollected.
      // That is what makes the suite pass on a machine with no credentials.
      exclude: [...configDefaults.exclude, ...(useDatabase ? [] : ['**/*.db.test.ts'])],
    },
  };
});
