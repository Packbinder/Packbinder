import { configDefaults, defineConfig } from 'vitest/config';

// Auf der CI mehr Zeit je Test und Hook (docs/betrieb/ci.md); feste Grenzen skalieren über TEST_TIME_FACTOR.
const ciTimeouts = process.env.CI === 'true' ? { testTimeout: 30_000, hookTimeout: 30_000 } : {};

export default defineConfig({
  test: { globalSetup: ['tests/helpers/worker-run.ts'], environment: 'node', env: { TZ: 'UTC' }, include: ['**/*-scale.test.ts'], exclude: [...configDefaults.exclude, 'site/**', '.next/**'], fileParallelism: false, maxWorkers: 1, ...ciTimeouts },
});
