import { fileURLToPath } from 'node:url';
import { configDefaults, defineConfig } from 'vitest/config';
// Auf der CI mehr Zeit je Test und Hook (docs/betrieb/ci.md); feste Grenzen skalieren über TEST_TIME_FACTOR.
const ciTimeouts = process.env.CI === 'true' ? { testTimeout: 30_000, hookTimeout: 30_000 } : {};
export default defineConfig({ resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } }, test: { environment: 'node', env: { TZ: 'UTC' }, include: ['**/*-memory.test.ts'], exclude: [...configDefaults.exclude, 'site/**', '.next/**'], fileParallelism: false, maxWorkers: 1, execArgv: ['--max-old-space-size=384'], ...ciTimeouts } });
