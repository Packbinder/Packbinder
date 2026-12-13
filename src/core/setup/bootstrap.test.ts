import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { card, catalogDb, moduleFixture, setRecord } from '../../../tests/helpers/catalog';
import { applyBatch, createApplyRun } from '../catalog/apply';
import { loadConfig } from '../config';
import { registerCatalogJob } from '../catalog/job';
import * as workers from '../catalog/worker-client';
import type { Db } from '../db/client';
import { catalogGame, catalogPackageState } from '../db/schema/catalog';
import { instanceMeta } from '../db/schema/meta';
import { createScheduler, lastRun } from '../jobs/scheduler';
import { registerPricingJobs } from '../pricing/job';
import { registerSetupBootstrap } from './bootstrap';
import { setupStatus } from './state';

// Plan Preise T3.3 (Spec §6): offene Kette catalog-sync → price-sync, fachlicher Erfolg, Fortsetzen nach Neustart.
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.restoreAllMocks());
const tick = () => new Promise(r => setTimeout(r, 10));
function gate() { let open!: () => void; const wait = new Promise<void>(r => { open = r; }); return { wait, open }; }
function pending(db: Db) {
  for (const [key, value] of [['setup_completed_at', '2026-10-25T00:00:00.000Z'], ['setup_bootstrap', 'pending']]) db.insert(instanceMeta).values({ key, value }).onConflictDoUpdate({ target: instanceMeta.key, set: { value } }).run();
}
function schedulerFor(db: Db, dir: string, env: Record<string, string> = {}) {
  const scheduler = createScheduler(db, { timezone: 'UTC' }); cleanup(() => scheduler.drain());
  const config = loadConfig({ DATA_DIR: dir, CATALOG_PACKAGE: 'on', ...env });
  registerCatalogJob(scheduler, config); registerPricingJobs(scheduler); registerSetupBootstrap(scheduler, config);
  return scheduler;
}
async function setup(env: Record<string, string> = {}) {
  const dir = tmp(); const db = await catalogDb(dir, cleanup); pending(db);
  return { db, dir, scheduler: schedulerFor(db, dir, env) };
}
const okPrices = { migration: null, games: [{ gameId: 'demo-game', sources: { 'demo-source': { status: 'ok' } } }], snapshot: {} };
function workersOk(order: string[] = []) {
  return {
    order,
    pkg: vi.spyOn(workers, 'runPackageInWorker').mockImplementation(async games => { order.push(`package:${games.join(',')}`); return { version: '20261025.1', games }; }),
    sync: vi.spyOn(workers, 'runSyncInWorker').mockImplementation(async gameId => { order.push(`sources:${gameId}`); return {} as never; }),
    prices: vi.spyOn(workers, 'runPricesInWorker').mockImplementation(async () => { order.push('prices'); return okPrices; }),
  };
}

test('a pending bootstrap runs package and sources, then prices, and only then is done', async () => {
  const { db, scheduler } = await setup(); const w = workersOk();
  expect(await scheduler.runNow('setup-bootstrap')).toMatchObject({ status: 'ok' });
  expect(w.order).toEqual(['package:demo-game', 'sources:demo-game', 'prices']);
  expect(setupStatus(db)).toMatchObject({ bootstrap: 'done', error: null });
});

test('CATALOG_UPDATE=false loads the package without sources, then prices', async () => {
  const { db, scheduler } = await setup({ CATALOG_UPDATE: 'false' }); const w = workersOk();
  expect(await scheduler.runNow('setup-bootstrap')).toMatchObject({ status: 'ok' });
  expect(w.order).toEqual(['package:demo-game', 'prices']); expect(w.sync).not.toHaveBeenCalled();
  expect(setupStatus(db).bootstrap).toBe('done');
});

// Codex-Gegenlesen PR #49 (high 2): reiner Paketbetrieb ohne passendes Paket lädt keinen Katalog; das ist kein Erfolg.
test('CATALOG_UPDATE=false without a package and without a catalog fails at the catalog step; retry loads it', async () => {
  const { db, scheduler } = await setup({ CATALOG_UPDATE: 'false' }); const w = workersOk();
  w.pkg.mockResolvedValueOnce({ skipped: 'no-package' } as never).mockResolvedValueOnce({ skipped: 'no-matching-games' } as never);
  for (let attempt = 0; attempt < 2; attempt++) {
    expect(await scheduler.runNow('setup-bootstrap')).toMatchObject({ status: 'error', error: { code: 'SETUP_CATALOG_MISSING' } });
    expect(setupStatus(db)).toMatchObject({ bootstrap: 'failed', error: { code: 'SETUP_CATALOG_MISSING', step: 'catalog' } });
    db.update(instanceMeta).set({ value: 'pending' }).where(eq(instanceMeta.key, 'setup_bootstrap')).run();
  }
  expect(w.prices).not.toHaveBeenCalled();
  // Erneuter Versuch beginnt wieder beim Katalog; diesmal liegt das Paket vor.
  w.order.length = 0;
  expect(await scheduler.runNow('setup-bootstrap')).toMatchObject({ status: 'ok' });
  expect(w.order).toEqual(['package:demo-game', 'prices']); expect(setupStatus(db).bootstrap).toBe('done');
});

test('CATALOG_UPDATE=false without a package is fine when the game already has a catalog', async () => {
  for (const existing of ['items', 'package'] as const) {
    const { db, scheduler } = await setup({ CATALOG_UPDATE: 'false' }); const w = workersOk();
    if (existing === 'items') applyBatch(db, createApplyRun(moduleFixture, { now: new Date('2026-10-01T00:00:00Z') }), [setRecord, card()]);
    else db.insert(catalogPackageState).values({ gameId: 'demo-game', version: '20261020.1', format: 'catalog/v1', status: 'complete', startedAt: 'x', finishedAt: 'x' }).run();
    w.pkg.mockResolvedValue({ skipped: existing === 'items' ? 'no-package' : 'already-complete' } as never);
    expect(await scheduler.runNow('setup-bootstrap')).toMatchObject({ status: 'ok' });
    expect(setupStatus(db)).toMatchObject({ bootstrap: 'done', error: null }); vi.restoreAllMocks();
  }
});

test('a package error inside an ok catalog run is a failure; prices never start', async () => {
  const { db, scheduler } = await setup(); const w = workersOk();
  w.pkg.mockRejectedValue(Object.assign(new Error('bad signature'), { code: 'PACKAGE_SIGNATURE' }));
  expect(await scheduler.runNow('setup-bootstrap')).toMatchObject({ status: 'error', error: { code: 'PACKAGE_SIGNATURE' } });
  expect(JSON.parse((await lastRun(db, 'catalog-sync'))!.message!)).toMatchObject({ result: { package: { error: { code: 'PACKAGE_SIGNATURE' } } } });
  expect(w.prices).not.toHaveBeenCalled();
  expect(setupStatus(db)).toMatchObject({ bootstrap: 'failed', error: { code: 'PACKAGE_SIGNATURE', step: 'catalog' } });
});

test('a failed catalog run (status error) is a failure', async () => {
  const { db, scheduler } = await setup(); const w = workersOk();
  w.sync.mockRejectedValue(Object.assign(new Error('HTTP 503'), { code: 'SOURCE_FETCH' }));
  expect(await scheduler.runNow('setup-bootstrap')).toMatchObject({ status: 'error' });
  expect(w.prices).not.toHaveBeenCalled();
  expect(setupStatus(db)).toMatchObject({ bootstrap: 'failed', error: { code: 'SOURCE_FETCH', step: 'catalog' } });
});

test('a source error inside an ok price run is a failure; a retry continues with prices only', async () => {
  const { db, scheduler } = await setup(); const w = workersOk();
  w.prices.mockResolvedValueOnce({ ...okPrices, games: [{ gameId: 'demo-game', sources: { 'demo-source': { status: 'error', error: 'HTTP 500' } } }] });
  expect(await scheduler.runNow('setup-bootstrap')).toMatchObject({ status: 'error', error: { code: 'SETUP_PRICES_FAILED' } });
  expect(setupStatus(db)).toMatchObject({ bootstrap: 'failed', error: { code: 'SETUP_PRICES_FAILED', step: 'prices' } });
  // Ein gescheiterter Bootstrap läuft nicht von selbst wieder an.
  expect(await scheduler.runNow('setup-bootstrap')).toMatchObject({ status: 'ok', result: { skipped: 'failed' } });
  db.update(instanceMeta).set({ value: 'pending' }).where(eq(instanceMeta.key, 'setup_bootstrap')).run();
  w.order.length = 0;
  expect(await scheduler.runNow('setup-bootstrap')).toMatchObject({ status: 'ok' });
  expect(w.order).toEqual(['prices']); expect(setupStatus(db)).toMatchObject({ bootstrap: 'done', error: null });
});

test('an off source is no failure', async () => {
  const { db, scheduler } = await setup(); const w = workersOk();
  w.prices.mockResolvedValue({ ...okPrices, games: [{ gameId: 'demo-game', sources: { 'demo-source': { status: 'off' } } }] });
  expect(await scheduler.runNow('setup-bootstrap')).toMatchObject({ status: 'ok' }); expect(setupStatus(db).bootstrap).toBe('done');
});

test('a catalog-sync already running is awaited and run again for the bootstrap', async () => {
  const { db, scheduler } = await setup(); const w = workersOk(); const first = gate(); let calls = 0;
  w.sync.mockImplementation(async gameId => { calls++; if (calls === 1) await first.wait; w.order.push(`sources:${gameId}`); return {} as never; });
  const other = scheduler.runNow('catalog-sync', { gameId: 'demo-game' }); await tick();
  const boot = scheduler.runNow('setup-bootstrap'); await tick();
  expect(w.prices).not.toHaveBeenCalled(); first.open();
  expect(await other).toMatchObject({ status: 'ok' }); expect(await boot).toMatchObject({ status: 'ok' });
  expect(calls).toBe(2); expect(w.order.at(-1)).toBe('prices'); expect(setupStatus(db).bootstrap).toBe('done');
});

test('stop during catalog-sync keeps the chain open; the next start continues it to done', async () => {
  const { db, dir, scheduler } = await setup(); const w = workersOk();
  w.sync.mockImplementationOnce(async (_game, signal) => {
    await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
    throw Object.assign(new Error('aborted'), { code: 'ABORT_ERR' });
  });
  const boot = scheduler.runNow('setup-bootstrap'); await tick();
  expect(setupStatus(db).bootstrap).toBe('running');
  await scheduler.drain();
  expect(await boot).toMatchObject({ status: 'error', error: { code: 'ABORTED' } });
  expect(setupStatus(db)).toMatchObject({ bootstrap: 'running', error: null }); expect(w.prices).not.toHaveBeenCalled();
  // Neustart: dieselbe Datenbank, neuer Scheduler; die Startaufgabe setzt die offene Kette fort.
  const restarted = schedulerFor(db, dir); await restarted.start();
  await restarted.idle();
  // Das Nachholen von catalog-sync und price-sync läuft beim Start mit; der Bootstrap reiht sich in dieselbe Queue.
  expect(setupStatus(db).bootstrap).toBe('done'); expect(w.prices).toHaveBeenCalled();
});

test('without an open chain the bootstrap does nothing, also at start', async () => {
  for (const state of [null, 'done', 'failed']) {
    const dir = tmp(); const db = await catalogDb(dir, cleanup); const w = workersOk();
    if (state) db.insert(instanceMeta).values({ key: 'setup_bootstrap', value: state }).run();
    db.update(catalogGame).set({ enabled: false }).run(); // kein Nachholen von Katalog und Preisen beim Start
    const scheduler = schedulerFor(db, dir); await scheduler.start(); await scheduler.idle();
    expect(await scheduler.runNow('setup-bootstrap')).toMatchObject({ status: 'ok', result: { skipped: state ?? 'none' } });
    expect(w.pkg).not.toHaveBeenCalled(); expect(w.prices).not.toHaveBeenCalled(); vi.restoreAllMocks();
  }
});
