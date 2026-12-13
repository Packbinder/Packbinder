import { signUpConfirmed as signUpServer } from './auth';
import { existsSync, readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { setTimeout } from 'node:timers/promises';
import { eq } from 'drizzle-orm';
import { expect, vi } from 'vitest';
import { moduleFixture } from './catalog';
import { startTestRuntime, validBody } from './auth';
import { catalogGame, catalogItem } from '../../src/core/db/schema/catalog';
import { runSyncInWorker } from '../../src/core/catalog/worker-client';

import { GET as health } from '../../src/app/api/health/route';
import { searchItems } from '../../src/core/catalog/read';
import { scaled } from './time';

// The test runtime and its threads must load the same native SQLite library,
// including after a production build has copied dependencies into standalone.
export const testWorkerDir = resolve('.next/test-worker');
/** Baut den Worker einmal je Vitest-Lauf (`PACKBINDER_TEST_RUN` aus `worker-run.ts`); ohne Kennung jedes Mal. */
export function buildTestWorker() {
  const run = process.env.PACKBINDER_TEST_RUN; const marker = join(testWorkerDir, 'run');
  if (run && existsSync(marker) && readFileSync(marker, 'utf8') === run) return;
  execFileSync('pnpm', ['exec', 'esbuild', 'src/core/catalog/worker.ts', '--bundle', '--platform=node', '--format=esm', '--target=node24', '--external:better-sqlite3', `--outfile=${testWorkerDir}/catalog-worker.mjs`], { stdio: 'pipe' });
  mkdirSync(join(testWorkerDir, 'mapping'), { recursive: true });
  copyFileSync('modules/games/yugioh/mapping/prints.jsonl', join(testWorkerDir, 'mapping/prints.jsonl'));
  const sealed = 'modules/games/pokemon/mapping/sealed-tcgplayer.jsonl';
  if (existsSync(sealed)) copyFileSync(sealed, join(testWorkerDir, 'mapping/sealed-tcgplayer.jsonl'));
  if (run) writeFileSync(marker, run);
}
/** Zeitgrenze für `beforeAll(buildTestWorker, …)`, skaliert wie jede feste Grenze (docs/betrieb/ci.md). */
export const BUILD_WORKER_MS = scaled(30_000);

export async function expectResponsiveCatalogSync(count: number, tmp: () => string, cleanup: (fn: () => unknown) => void) {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1'); vi.stubEnv('PACKBINDER_TEST_CATALOG_COUNT', String(count));
  const dir = tmp(); const rt = await startTestRuntime({ dir, cleanup, env: { CATALOG_UPDATE: 'false', WORKER_DIR: testWorkerDir, REGISTRATION_OPEN: 'true' } });
  rt.db.update(catalogGame).set({ enabled: true }).where(eq(catalogGame.id, moduleFixture.manifest.id)).run();
  const signal = new AbortController(); const job = runSyncInWorker(moduleFixture.manifest.id, signal.signal); cleanup(() => { signal.abort(); return job.catch(() => {}); });
  // Observe real inserts to prove requests overlap the worker's DB workload.
  for (let n = 0; n < 300 && !rt.db.select().from(catalogItem).limit(1).get(); n++) await setTimeout(10);
  expect(rt.db.select().from(catalogItem).limit(1).get()).toBeTruthy();
  let start = performance.now(); expect((await health(new Request('http://localhost:3000/api/health'))).status).toBe(200); const healthMs = performance.now() - start; expect(healthMs).toBeLessThan(scaled(200));
  start = performance.now(); await searchItems(moduleFixture.manifest.id, 'Demo'); const searchMs = performance.now() - start; expect(searchMs).toBeLessThan(scaled(200));
  // The account write must start while the worker still has batches to commit.
  expect(rt.db.select().from(catalogItem).all().length).toBeLessThan(count);
  start = performance.now(); await signUpServer(validBody('worker@example.test')); const signupMs = performance.now() - start; expect(signupMs).toBeLessThan(scaled(1000));
  console.info(JSON.stringify({ healthMs, searchMs, signupMs }));
  const result = await job; expect(result.items.inserted).toBe(count);
  vi.stubEnv('PACKBINDER_TEST_CATALOG_DELAY_MS', '10');
  const running = rt.scheduler.runNow('catalog-sync', { gameId: moduleFixture.manifest.id });
  await setTimeout(200); await rt.scheduler.drain(); expect(await running).toMatchObject({ status: 'error', error: { code: 'ABORTED' } });
  const stoppedCount = rt.db.select().from(catalogItem).all().length; await setTimeout(100); expect(rt.db.select().from(catalogItem).all()).toHaveLength(stoppedCount);
}
