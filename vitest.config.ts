import { fileURLToPath } from 'node:url';
import { configDefaults, defineConfig } from 'vitest/config';

// Auf der CI (geteilter Runner) mehr Zeit je Test und Hook; lokal gelten Vitests 5 s (docs/betrieb/ci.md).
const ciTimeouts = process.env.CI === 'true' ? { testTimeout: 30_000, hookTimeout: 30_000 } : {};

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  // Feste Prozess-Zeitzone, damit Zeitzonen-Tests auf jedem Rechner dasselbe beweisen.
  test: { globalSetup: ['tests/helpers/worker-run.ts'], environment: 'node', env: { TZ: 'UTC' }, fileParallelism: false, maxWorkers: 1, ...ciTimeouts,
    // next-intl importiert `next/navigation` ohne Endung; inline löst Vite das wie Next auf.
    server: { deps: { inline: ['next-intl'] } },
    // Fixtures der Gates sind Prüfgegenstand, keine Tests; Größen- und Speicherproben haben eigene Configs (Namensregel), die Kopien
    // im Build (`.next/`) laufen nie mit.
    exclude: [...configDefaults.exclude, 'site/**', 'scripts/scan-messung/vision/**', 'tests/gates/fixtures/**', 'e2e/**', '.next/**', '**/*-scale.test.ts', '**/*-memory.test.ts'] },
});
