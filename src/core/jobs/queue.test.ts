import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { catalogDb } from '../../../tests/helpers/catalog';
import { loadConfig } from '../config';
import { registerCatalogJob } from '../catalog/job';
import * as workers from '../catalog/worker-client';
import { registerPricingJobs } from '../pricing/job';
import { createScheduler } from './scheduler';

// Plan Preise T3.1 (Spec §6): catalog-sync, price-sync und collection-snapshot teilen eine Worker-Queue.
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.restoreAllMocks());
async function setup(env: Record<string, string> = {}) {
  const dir = tmp(); const db = await catalogDb(dir, cleanup);
  const scheduler = createScheduler(db, { timezone: 'UTC' }); cleanup(() => scheduler.drain());
  registerCatalogJob(scheduler, loadConfig({ DATA_DIR: dir, CATALOG_PACKAGE: 'off', ...env })); registerPricingJobs(scheduler);
  return { db, scheduler };
}
const tick = () => new Promise(r => setTimeout(r, 10));
function gate() { let open!: () => void; const wait = new Promise<void>(r => { open = r; }); return { wait, open }; }

test('price-sync and snapshot wait for a running catalog-sync, in request order', async () => {
  const { scheduler } = await setup(); const order: string[] = []; const catalog = gate();
  vi.spyOn(workers, 'runSyncInWorker').mockImplementation(async () => { order.push('catalog-start'); await catalog.wait; order.push('catalog-end'); return {} as never; });
  vi.spyOn(workers, 'runPricesInWorker').mockImplementation(async () => { order.push('prices'); return {}; });
  vi.spyOn(workers, 'runSnapshotInWorker').mockImplementation(async () => { order.push('snapshot'); return {}; });
  const sync = scheduler.runNow('catalog-sync'); await tick();
  const price = scheduler.runNow('price-sync'); const snapshot = scheduler.runNow('collection-snapshot'); await tick();
  expect(order).toEqual(['catalog-start']); catalog.open();
  expect(await sync).toMatchObject({ status: 'ok' }); expect(await price).toMatchObject({ status: 'ok' }); expect(await snapshot).toMatchObject({ status: 'ok' });
  expect(order).toEqual(['catalog-start', 'catalog-end', 'prices', 'snapshot']);
});

test('catalog-sync, its package run included, waits for a running price-sync', async () => {
  const { scheduler } = await setup({ CATALOG_PACKAGE: 'on' }); const order: string[] = []; const prices = gate();
  vi.spyOn(workers, 'runPricesInWorker').mockImplementation(async () => { order.push('prices-start'); await prices.wait; order.push('prices-end'); return {}; });
  vi.spyOn(workers, 'runPackageInWorker').mockImplementation(async () => { order.push('package'); return { skipped: 'no-package' as const }; });
  vi.spyOn(workers, 'runSyncInWorker').mockImplementation(async () => { order.push('catalog'); return {} as never; });
  const price = scheduler.runNow('price-sync'); await tick();
  const sync = scheduler.runNow('catalog-sync'); await tick();
  expect(order).toEqual(['prices-start']); prices.open();
  expect(await price).toMatchObject({ status: 'ok' }); expect(await sync).toMatchObject({ status: 'ok' });
  expect(order).toEqual(['prices-start', 'prices-end', 'package', 'catalog']);
});

test('stop during catalog-sync aborts it, waits for its exit and never starts the queued price-sync', async () => {
  const { scheduler } = await setup(); let exited = false;
  vi.spyOn(workers, 'runSyncInWorker').mockImplementation(async (_game, signal) => {
    await new Promise<void>(resolve => signal.addEventListener('abort', () => setTimeout(() => { exited = true; resolve(); }, 30), { once: true }));
    throw Object.assign(new Error('aborted'), { code: 'ABORT_ERR' });
  });
  const prices = vi.spyOn(workers, 'runPricesInWorker').mockResolvedValue({});
  const sync = scheduler.runNow('catalog-sync'); await tick(); const price = scheduler.runNow('price-sync'); await tick();
  await scheduler.drain();
  expect(exited).toBe(true);
  expect(await sync).toMatchObject({ status: 'error', error: { code: 'ABORTED' } });
  expect(await price).toMatchObject({ status: 'error', error: { code: 'ABORTED' } });
  expect(prices).not.toHaveBeenCalled();
});

test('no two worker runs overlap across catalog, prices, snapshot, delete and prune', async () => {
  const { scheduler } = await setup({ CATALOG_PACKAGE: 'on' }); let active = 0; let peak = 0; let calls = 0;
  async function work<T>(value: T): Promise<T> { active++; calls++; peak = Math.max(peak, active); await tick(); active--; return value; }
  vi.spyOn(workers, 'runPackageInWorker').mockImplementation(() => work({ skipped: 'no-package' as const }));
  vi.spyOn(workers, 'runSyncInWorker').mockImplementation(() => work({} as never));
  vi.spyOn(workers, 'runPricesInWorker').mockImplementation(() => work({}));
  vi.spyOn(workers, 'runSnapshotInWorker').mockImplementation(() => work({}));
  vi.spyOn(workers, 'runPriceDeleteInWorker').mockImplementation(gameId => work({ gameId, bytes: 0 }));
  vi.spyOn(workers, 'runPricePruneInWorker').mockImplementation(profile => work({ profile, games: [] }));
  const runs = await Promise.all([
    scheduler.runNow('price-sync'), scheduler.runNow('catalog-sync'), scheduler.runNow('collection-snapshot'),
    scheduler.runNow('price-delete', { gameId: 'demo-game' }), scheduler.runNow('price-prune', { profile: 'hobby' }),
  ]);
  expect(runs.map(r => r.status)).toEqual(['ok', 'ok', 'ok', 'ok', 'ok']);
  expect(calls).toBe(6); expect(peak).toBe(1);
});
