import { testPackage, packageRows, testKeys, CARD_ID } from '../../../tests/helpers/catalog-package';
import { importCurrentPackage, importPackage } from './package-import';
import { downloadPackage } from './package-download';
import { lastDownload } from './download-state';
import { catalogServer, dirFingerprint, publishTestPackage } from '../../../tests/helpers/catalog-server';
import { resolve } from 'node:path';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { catalogDb, moduleFixture } from '../../../tests/helpers/catalog';
import { sealedModule } from '../../../tests/contract/fixtures/ok-sealed';
import { closeDatabase, openDatabase } from '../db/client';
import { catalogGame, catalogItem } from '../db/schema/catalog';
import { loadConfig } from '../config';
import { createScheduler, lastRun } from '../jobs/scheduler';
import * as games from '../modules/games';
import * as worker from './worker-client';
import { syncGame } from './sync';
import { CATALOG_SYNC_DEADLINE_MS, registerCatalogJob, requestPackageRun } from './job';

const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.restoreAllMocks());
test.each(['empty', 'gitkeep', 'missing'])('package on with %s package directory reports no package and still syncs sources', async kind => {
  const dir = tmp(); const db = await catalogDb(dir, cleanup); const pkg = join(tmp(), 'package');
  if (kind !== 'missing') await mkdir(pkg, { recursive: true });
  if (kind === 'gitkeep') await writeFile(join(pkg, '.gitkeep'), '');
  vi.spyOn(games, 'gameModules').mockReturnValue([moduleFixture]);
  vi.spyOn(worker, 'runPackageInWorker').mockImplementation((games, signal) => importPackage(db, pkg, { games, signal, keysDir: testKeys }));
  vi.spyOn(worker, 'runSyncInWorker').mockImplementation((gameId, signal) => syncGame({ dataDir: dir, gameId, signal, version: 'test' }));
  const scheduler = createScheduler(db, { timezone: 'UTC' }); cleanup(() => scheduler.drain());
  registerCatalogJob(scheduler, loadConfig({ DATA_DIR: dir, CATALOG_PACKAGE: 'on', CATALOG_PACKAGE_DIR: pkg }));
  const noPackage = { skipped: 'no-package' };
  expect(await requestPackageRun(scheduler)).toMatchObject({ status: 'ok', result: { package: noPackage } });
  const synced = await scheduler.runNow('catalog-sync', { gameId: moduleFixture.manifest.id });
  expect(synced).toMatchObject({ status: 'ok', result: { package: noPackage } });
  expect(JSON.parse((await lastRun(db, 'catalog-sync'))!.message!).result.package).toEqual(noPackage);
  expect(db.select().from(catalogItem).all().length).toBeGreaterThan(0);
  expect(db.select().from(catalogGame).get()?.lastSyncAt).not.toBeNull();
});
test('present manifest with missing package files still reports a package error and syncs sources', async () => {
  const dir = tmp(); const db = await catalogDb(dir, cleanup); const pkg = tmp();
  await mkdir(pkg, { recursive: true }); await writeFile(join(pkg, 'manifest.json'), '{}');
  vi.spyOn(games, 'gameModules').mockReturnValue([moduleFixture]);
  vi.spyOn(worker, 'runPackageInWorker').mockImplementation((games, signal) => importPackage(db, pkg, { games, signal, keysDir: testKeys }));
  vi.spyOn(worker, 'runSyncInWorker').mockImplementation((gameId, signal) => syncGame({ dataDir: dir, gameId, signal, version: 'test' }));
  const scheduler = createScheduler(db, { timezone: 'UTC' }); cleanup(() => scheduler.drain());
  registerCatalogJob(scheduler, loadConfig({ DATA_DIR: dir, CATALOG_PACKAGE: 'on', CATALOG_PACKAGE_DIR: pkg }));
  expect(await scheduler.runNow('catalog-sync', { gameId: moduleFixture.manifest.id })).toMatchObject({ status: 'ok', result: { package: { error: { code: 'ENOENT' } } } });
  expect(db.select().from(catalogItem).all().length).toBeGreaterThan(0);
});
test('restart catches up game B even after game A was manually synced after the daily slot', async () => {
  const dir = tmp(); let db = await catalogDb(dir, cleanup);
  db.insert(catalogGame).values({ id: sealedModule.manifest.id, kind: 'sealed', enabled: true, updatedAt: 'now' }).run();
  vi.spyOn(games, 'gameModules').mockReturnValue([moduleFixture, sealedModule]);
  // Only replace worker transport: both modules still fetch/apply through the real sync path.
  vi.spyOn(worker, 'runSyncInWorker').mockImplementation((gameId, signal) => syncGame({ dataDir: dir, gameId, signal, version: '0.1.0' }));
  const config = loadConfig({ DATA_DIR: dir, MIGRATIONS_DIR: resolve('drizzle'), CATALOG_UPDATE: 'true', TZ: 'UTC' });
  const now = () => new Date('2026-10-19T05:00:00Z');
  const before = createScheduler(db, { timezone: 'UTC', now });
  registerCatalogJob(before, config);
  expect(await before.runNow('catalog-sync', { gameId: moduleFixture.manifest.id })).toMatchObject({ status: 'ok' });
  expect(db.select().from(catalogGame).where(eq(catalogGame.id, moduleFixture.manifest.id)).get()?.lastSyncAt).not.toBeNull();
  expect(db.select().from(catalogGame).where(eq(catalogGame.id, sealedModule.manifest.id)).get()?.lastSyncAt).toBeNull();
  await before.drain(); await closeDatabase(db);
  db = await openDatabase(dir); cleanup(() => closeDatabase(db));
  const restarted = createScheduler(db, { timezone: 'UTC', now }); cleanup(() => restarted.drain());
  registerCatalogJob(restarted, config); await restarted.start(); await restarted.idle();
  expect(db.select().from(catalogGame).where(eq(catalogGame.id, sealedModule.manifest.id)).get()?.lastSyncAt).not.toBeNull();
  expect(db.select().from(catalogItem).where(eq(catalogItem.gameId, sealedModule.manifest.id)).get()?.nameEn).toBe('Box');
  expect(await lastRun(db, 'catalog-sync')).toMatchObject({ status: 'ok' });
});

test('packages for all games precede sources, and a running source failure still drains newly enabled games', async () => {
  const dir = tmp(); const db = await catalogDb(dir, cleanup);
  db.insert(catalogGame).values({ id: sealedModule.manifest.id, kind: 'sealed', enabled: false, updatedAt: 'now' }).run();
  const events: string[] = []; let release!: () => void; let entered!: () => void;
  const waiting = new Promise<void>(r => { release = r; }); const started = new Promise<void>(r => { entered = r; });
  vi.spyOn(worker, 'runPackageInWorker').mockImplementation(async (games) => { events.push(games.join(',')); return { games, version: '20261020.1' }; });
  vi.spyOn(worker, 'runSyncInWorker').mockImplementation(async () => { entered(); await waiting; throw new Error('503'); });
  const scheduler = createScheduler(db, { timezone: 'UTC' }); cleanup(() => scheduler.drain());
  registerCatalogJob(scheduler, loadConfig({ DATA_DIR: dir }));
  const run = scheduler.runNow('catalog-sync'); await started;
  db.update(catalogGame).set({ enabled: true }).where(eq(catalogGame.id, sealedModule.manifest.id)).run();
  await requestPackageRun(scheduler); release();
  expect(await run).toMatchObject({ status: 'error' });
  expect(events[0]).toBe(moduleFixture.manifest.id); expect(events.at(-1)).toContain(sealedModule.manifest.id);
});

test('package off never reads a package and sync keeps local IDs', async () => {
  const dir = tmp(); const db = await catalogDb(dir, cleanup);
  vi.spyOn(games, 'gameModules').mockReturnValue([moduleFixture]);
  vi.spyOn(worker, 'runSyncInWorker').mockImplementation((gameId, signal) => syncGame({ dataDir: dir, gameId, signal, version: 'test' }));
  const packageCall = vi.spyOn(worker, 'runPackageInWorker');
  const scheduler = createScheduler(db, { timezone: 'UTC' }); cleanup(() => scheduler.drain());
  registerCatalogJob(scheduler, loadConfig({ DATA_DIR: dir, CATALOG_PACKAGE: 'off' }));
  expect(await scheduler.runNow('catalog-sync')).toMatchObject({ status: 'ok' });
  expect(packageCall).not.toHaveBeenCalled(); expect(db.select().from(catalogItem).get()?.id).toMatch(/^l_/);
});

test('two enabled games get offline package IDs before the first source fails', async () => {
  const dir = tmp(); const db = await catalogDb(dir, cleanup); const otherId = '01K80000000000000000000003';
  db.insert(catalogGame).values({ id: sealedModule.manifest.id, kind: 'sealed', enabled: true, updatedAt: 'now' }).run();
  const pkg = await testPackage(tmp(), { games: { 'demo-game': packageRows(), [sealedModule.manifest.id]: [{ id: otherId, kind: 'sealed', keyOnly: false, category: 'display', fields: { nameEn: { value: 'Synthetic Box', origin: 'demo-source' } }, keys: [{ source: 'demo-source', externalId: 'box-offline', status: 'active' }], priceKeys: [{ source: 'demo-source', externalId: 'box-offline', field: 'trend', variant: '' }] }] } });
  vi.spyOn(worker, 'runPackageInWorker').mockImplementation((games, signal) => importPackage(db, pkg, { games, signal, keysDir: testKeys }));
  vi.spyOn(worker, 'runSyncInWorker').mockRejectedValue(new Error('503 offline'));
  const scheduler = createScheduler(db, { timezone: 'UTC' }); cleanup(() => scheduler.drain()); registerCatalogJob(scheduler, loadConfig({ DATA_DIR: dir }));
  expect(await scheduler.runNow('catalog-sync')).toMatchObject({ status: 'error' });
  expect(db.select().from(catalogItem).all().map(i => i.id)).toEqual(expect.arrayContaining([CARD_ID, otherId]));
});

async function downloadJob(env: Record<string, string> = {}) {
  const dir = tmp(); const db = await catalogDb(dir, cleanup); const image = await testPackage(join(tmp(), 'package'), { version: '20261020.1' });
  const root = tmp(); const server = await catalogServer(root, cleanup); const calls: string[] = [];
  vi.spyOn(games, 'gameModules').mockReturnValue([moduleFixture]);
  const config = loadConfig({ DATA_DIR: dir, CATALOG_PACKAGE_DIR: image, CATALOG_PUBLIC_KEYS: testKeys, CATALOG_UPDATE: 'false', CATALOG_URL: server.url, ...env });
  // Nur der Worker-Transport ist ersetzt: Download, Wahl des Pakets und Import laufen über die echten Funktionen.
  const download = vi.spyOn(worker, 'runDownloadInWorker').mockImplementation((keep, floor, signal) => { calls.push('download'); return downloadPackage({ url: config.catalogUrl!, dataDir: dir, imageDir: image, keysDir: testKeys, appVersion: 'test', signal, keep, floor }); });
  vi.spyOn(worker, 'runPackageInWorker').mockImplementation(async (games, signal) => { calls.push('package'); return importCurrentPackage(db, { imageDir: image, dataDir: dir, keysDir: testKeys, games, signal }); });
  vi.spyOn(worker, 'runSyncInWorker').mockImplementation((gameId, signal) => { calls.push('sync'); return syncGame({ dataDir: dir, gameId, signal, version: 'test' }); });
  const scheduler = createScheduler(db, { timezone: 'UTC' }); cleanup(() => scheduler.drain());
  registerCatalogJob(scheduler, config);
  return { db, image, root, server, scheduler, calls, download, fingerprint: await dirFingerprint(image) };
}
test('a manual run with CATALOG_UPDATE=false downloads first, imports the newer package, then syncs sources', async () => {
  const { db, image, root, scheduler, calls, download, fingerprint } = await downloadJob(); await publishTestPackage(root, { version: '20261021.1' });
  const run = await scheduler.runNow('catalog-sync', { gameId: moduleFixture.manifest.id });
  expect(run).toMatchObject({ status: 'ok', result: { download: { status: 'downloaded', version: '20261021.1' }, package: { version: '20261021.1' } } });
  expect(calls).toEqual(['download', 'package', 'sync']); expect(download).toHaveBeenCalledWith([], null, expect.anything());
  expect(await dirFingerprint(image)).toEqual(fingerprint);
  expect(lastDownload(db)).toMatchObject({ status: 'downloaded', version: '20261021.1' });
  // Der nächste Lauf nennt die importierte Version, damit der Download sie behält.
  await publishTestPackage(root, { version: '20261022.1' });
  expect(await scheduler.runNow('catalog-sync')).toMatchObject({ status: 'ok', result: { download: { status: 'downloaded', version: '20261022.1' } } });
  expect(download).toHaveBeenLastCalledWith(['20261021.1'], '20261021.1', expect.anything());
});
test('without network the image package applies, the error is kept and the job stays green', async () => {
  const { db, scheduler, calls } = await downloadJob({ CATALOG_URL: 'http://127.0.0.1:9/catalog/v1/' });
  const run = await scheduler.runNow('catalog-sync', { gameId: moduleFixture.manifest.id });
  expect(run).toMatchObject({ status: 'ok', result: { download: { error: { code: 'NETWORK' } }, package: { version: '20261020.1' } } });
  expect(calls).toEqual(['download', 'package', 'sync']);
  expect(lastDownload(db)).toMatchObject({ status: 'error', error: { code: 'NETWORK' } });
  expect(JSON.parse((await lastRun(db, 'catalog-sync'))!.message!).result.download.error.code).toBe('NETWORK');
});
test('without an image package or reachable download, the catalog still loads from live sources', async () => {
  const { db, image, scheduler, calls } = await downloadJob({ CATALOG_URL: 'http://127.0.0.1:9/catalog/v1/' });
  await rm(image, { recursive: true });
  expect(await scheduler.runNow('catalog-sync', { gameId: moduleFixture.manifest.id })).toMatchObject({ status: 'ok', result: { download: { error: { code: 'NETWORK' } }, package: { skipped: 'no-package' } } });
  expect(calls).toEqual(['download', 'package', 'sync']);
  expect(db.select().from(catalogItem).all().length).toBeGreaterThan(0);
});
test.each([['package-only run', {}], ['CATALOG_URL=off', { CATALOG_URL: 'off' }], ['CATALOG_PACKAGE=off', { CATALOG_PACKAGE: 'off' }]])('%s never fetches', async (kind, env) => {
  const { root, server, scheduler, calls, db } = await downloadJob(env); await publishTestPackage(root, { version: '20261021.1' });
  const run = kind === 'package-only run' ? await requestPackageRun(scheduler) : await scheduler.runNow('catalog-sync', { gameId: moduleFixture.manifest.id });
  expect(run).toMatchObject({ status: 'ok' }); expect(calls).not.toContain('download');
  expect(server.requests).toEqual([]); expect(lastDownload(db)).toBeNull();
});

// #94: Der Instanz-Lauf des Katalogs hat eine Gesamtfrist von sechs Stunden, für alle Spiele dieselbe; das Budget beendet den Abgleich danach geordnet.
test('catalog-sync gives every game the same deadline six hours after the start; a passed deadline ends the sync as a budget stop', async () => {
  const dir = tmp(); const db = await catalogDb(dir, cleanup);
  db.insert(catalogGame).values({ id: sealedModule.manifest.id, kind: 'sealed', enabled: true, updatedAt: 'now' }).run();
  vi.spyOn(games, 'gameModules').mockReturnValue([moduleFixture, sealedModule]);
  const deadlines: (number | undefined)[] = [];
  vi.spyOn(worker, 'runSyncInWorker').mockImplementation(async (_gameId, _signal, deadlineMs) => { deadlines.push(deadlineMs); return {} as never; });
  const scheduler = createScheduler(db, { timezone: 'UTC' }); cleanup(() => scheduler.drain());
  registerCatalogJob(scheduler, loadConfig({ DATA_DIR: dir, CATALOG_PACKAGE: 'off' }));
  const before = Date.now(); expect(await scheduler.runNow('catalog-sync')).toMatchObject({ status: 'ok' }); const after = Date.now();
  expect(CATALOG_SYNC_DEADLINE_MS).toBe(6 * 3_600_000);
  expect(deadlines).toHaveLength(2); expect(new Set(deadlines).size).toBe(1);
  expect(deadlines[0]).toBeGreaterThanOrEqual(before + CATALOG_SYNC_DEADLINE_MS); expect(deadlines[0]).toBeLessThanOrEqual(after + CATALOG_SYNC_DEADLINE_MS);
  const stopped = await syncGame({ dataDir: dir, gameId: moduleFixture.manifest.id, signal: new AbortController().signal, version: 'test', deadlineMs: Date.now() - 1 });
  expect(stopped.budget.stops).toContainEqual({ kind: 'deadline', reason: 'abgebrochen wegen Budget' });
});
// Ausfall 24.11.2026: Ohne Statistik wählte SQLite für die Preisschlüssel einen falschen Index. Nach jedem Katalog-Lauf steht sie für die
// neuen Zeilen; ein Fehler von `optimize` steht nur im Log, der Lauf bleibt grün.
test('a finished catalog-sync analyzes the database; a failing optimize keeps the run green', async () => {
  const dir = tmp(); const db = await catalogDb(dir, cleanup);
  const insert = db.$client.prepare('INSERT INTO catalog_price_key (item_id, variant, source, external_id, field) VALUES (?, ?, ?, ?, ?)'); let round = 0;
  vi.spyOn(worker, 'runSyncInWorker').mockImplementation(async () => {
    db.$client.exec('PRAGMA foreign_keys = OFF; BEGIN'); round++;
    for (let i = 0; i < 2000; i++) insert.run(`item-${round}-${i}`, 'plain', 'cardmarket', `${round}-${i}`, 'trend');
    db.$client.exec('COMMIT; PRAGMA foreign_keys = ON');
    return {} as Awaited<ReturnType<typeof worker.runSyncInWorker>>;
  });
  const scheduler = createScheduler(db, { timezone: 'UTC' }); cleanup(() => scheduler.drain());
  registerCatalogJob(scheduler, loadConfig({ DATA_DIR: dir, CATALOG_PACKAGE: 'off' }));
  expect(await scheduler.runNow('catalog-sync')).toMatchObject({ status: 'ok' });
  expect(db.$client.prepare(`SELECT count(*) AS n FROM sqlite_stat1 WHERE tbl = 'catalog_price_key'`).get()).toEqual({ n: 2 });

  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const pragma = db.$client.pragma.bind(db.$client);
  vi.spyOn(db.$client, 'pragma').mockImplementation((source, options) => {
    if (/^optimize\b/.test(source)) throw Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' });
    return pragma(source, options);
  });
  expect(await scheduler.runNow('catalog-sync')).toMatchObject({ status: 'ok' });
  expect(warn).toHaveBeenCalledWith('Packbinder: Statistik der Datenbank nicht aktualisiert (SQLITE_BUSY)');
});
