import { expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { collectionDb } from '../../../tests/helpers/collection';
import { createScheduler } from '../jobs/scheduler';
import { PRICE_SYNC_DEADLINE_MS, registerPricingJobs } from './job';
import * as workers from '../catalog/worker-client';
const tmp = useTmpDir(); const cleanup = useCleanup();
test('price-sync passes cancellation to built worker and drain waits for exit', async () => {
  const { db } = await collectionDb(tmp(), cleanup); const scheduler = createScheduler(db, { timezone: 'Europe/Berlin' });
  let aborted = false;
  vi.spyOn(workers, 'runPricesInWorker').mockImplementation(async (_game, signal) => { await new Promise<void>(resolve => signal.addEventListener('abort', () => { aborted = true; setTimeout(resolve, 30); }, { once: true })); if (signal.aborted) throw Error('aborted'); return {}; });
  cleanup(() => vi.restoreAllMocks()); registerPricingJobs(scheduler);
  const run = scheduler.runNow('price-sync'); await new Promise(r => setTimeout(r, 10)); await scheduler.drain();
  expect(aborted).toBe(true); expect(await run).toMatchObject({ status: 'error', error: { code: 'ABORTED' } });
});

test('parallel price and snapshot requests serialize on one queue', async () => {
  const { db } = await collectionDb(tmp(), cleanup); const scheduler = createScheduler(db, { timezone: 'Europe/Berlin' });
  const order: string[] = []; let release!: () => void;
  vi.spyOn(workers, 'runPricesInWorker').mockImplementation(async () => { order.push('prices-start'); await new Promise<void>(resolve => { release = resolve; }); order.push('prices-end'); return {}; });
  vi.spyOn(workers, 'runSnapshotInWorker').mockImplementation(async () => { order.push('snapshot'); return {}; });
  cleanup(() => vi.restoreAllMocks()); registerPricingJobs(scheduler);
  const price = scheduler.runNow('price-sync'); const snapshot = scheduler.runNow('collection-snapshot');
  await new Promise(r => setTimeout(r, 10)); expect(order).toEqual(['prices-start']); release();
  expect(await price).toMatchObject({ status: 'ok' }); expect(await snapshot).toMatchObject({ status: 'ok' });
  expect(order).toEqual(['prices-start', 'prices-end', 'snapshot']); await scheduler.drain();
});

// #94: Der Preisabruf hat eine Gesamtfrist; der Worker bricht danach am nächsten Prüfpunkt ab (`DEADLINE`).
test('price-sync gives the worker a deadline two hours after the start', async () => {
  const { db } = await collectionDb(tmp(), cleanup); const scheduler = createScheduler(db, { timezone: 'Europe/Berlin' });
  const deadlines: (number | undefined)[] = [];
  vi.spyOn(workers, 'runPricesInWorker').mockImplementation(async (_game, _signal, deadlineMs) => { deadlines.push(deadlineMs); return {}; });
  cleanup(() => vi.restoreAllMocks()); registerPricingJobs(scheduler);
  const before = Date.now(); expect(await scheduler.runNow('price-sync')).toMatchObject({ status: 'ok' }); const after = Date.now();
  expect(PRICE_SYNC_DEADLINE_MS).toBe(2 * 3_600_000);
  expect(deadlines[0]).toBeGreaterThanOrEqual(before + PRICE_SYNC_DEADLINE_MS); expect(deadlines[0]).toBeLessThanOrEqual(after + PRICE_SYNC_DEADLINE_MS);
  await scheduler.drain();
});

// Gegenlesen PR #108: Die Frist beginnt erst, wenn der Preisjob in der Queue an der Reihe ist.
test('price-sync gets the full deadline after waiting three hours in the queue', async () => {
  const { db } = await collectionDb(tmp(), cleanup); const scheduler = createScheduler(db, { timezone: 'Europe/Berlin' });
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-11T04:00:00Z') });
  cleanup(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
  let release!: () => void; const deadlines: (number | undefined)[] = [];
  vi.spyOn(workers, 'runSnapshotInWorker').mockImplementation(async () => { await new Promise<void>(resolve => { release = resolve; }); return {}; });
  vi.spyOn(workers, 'runPricesInWorker').mockImplementation(async (_game, _signal, deadlineMs) => { deadlines.push(deadlineMs); return {}; });
  registerPricingJobs(scheduler);
  const snapshot = scheduler.runNow('collection-snapshot'); await new Promise(r => setTimeout(r, 10));
  const price = scheduler.runNow('price-sync'); await new Promise(r => setTimeout(r, 10));
  vi.setSystemTime(new Date('2026-11-11T07:00:00Z')); release();
  expect(await snapshot).toMatchObject({ status: 'ok' }); expect(await price).toMatchObject({ status: 'ok' });
  expect(deadlines).toEqual([Date.parse('2026-11-11T07:00:00Z') + PRICE_SYNC_DEADLINE_MS]);
  await scheduler.drain();
});
