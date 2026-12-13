import { copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { priceViews } from '../../../../tests/helpers/price-file';
import { useCleanup, useTmpDir } from '../../../../tests/helpers/tmp';
import { collectionDb, ownedEarly } from '../../../../tests/helpers/collection';
import { closeDatabase, openDatabase, type Db } from '../../db/client';
import { runMigrations } from '../../db/migrate';
import { openPriceFileWrite, pricesDirFor } from '../../db/prices/file';
import { catalogGame, catalogItem, catalogPriceKey } from '../../db/schema/catalog';
import { instanceMeta } from '../../db/schema/meta';
import { collectionSnapshot, priceFetch, pricePoint } from '../../db/schema/pricing';
import { addEntry } from '../../collection/commands';
import { marketPrice, syncPrices } from '../import';
import { collectionValue, collectionValueSync } from '../value';
import { snapshotAll } from '../snapshot';
import { finishPriceMigration, migrateGamePrices } from './migrate';
import * as markers from './markers';
import * as priceMigrate from '../../db/prices/migrate';
import { migrationBlocked, pricesMigrated } from './markers';
const tmp = useTmpDir(); const cleanup = useCleanup(); afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
const days = ['2026-10-17', '2026-10-18', '2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22', '2026-10-23', '2026-10-24'];
const fileOf = (db: Db) => { const f = priceViews(openPriceFileWrite(pricesDirFor(db), 'demo-game')); cleanup(() => f.close()); return f; };
const meta = (db: Db, key: string) => db.select().from(instanceMeta).where(eq(instanceMeta.key, key)).get()?.value;

test('filled previous version: every old day keeps its value and day state; gaps stay without price', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const dir = tmp(); copyFileSync('tests/fixtures/db/after-0011.sqlite', join(dir, 'packbinder.sqlite'));
  const db = await openDatabase(dir); cleanup(() => closeDatabase(db));
  expect((await runMigrations(db, { migrationsDir: resolve('drizzle') })).applied).toEqual(['0012_owned_since', '0013_setup_marker', '0014_currencies', '0015_own_product_review_hold', '0016_ideas', '0017_entry_status', '0018_import_manifest', '0019_import_pending', '0020_order_import_key', '0021_image_ref', '0022_entry_photo', '0023_shared_photo', '0024_entry_sale', '0025_wishlist', '0026_entry_ordered', '0027_value_rules', '0028_entry_grading', '0029_price_alerts', '0030_passkey', '0031_email_verification', '0032_catalog_correction', '0033_pending_variant_hint', '0034_monthly_report', '0035_idea_topics']);
  const ctx = { userId: 'fixture-m4', role: 'user' as const, db };
  const keys = [{ gameId: 'demo-game', source: 'cardmarket', externalId: '1', field: 'trend' }, { gameId: 'demo-game', source: 'demo-source', externalId: 'd-1', field: 'trend' }];
  const observe = () => ({
    values: days.map(day => collectionValueSync(ctx, {}, { now: new Date(`${day}T12:00:00Z`), timezone: 'UTC', maxAgeDays: 7 })),
    prices: days.flatMap(day => keys.map(key => marketPrice(db, { ...key, day }))),
  });
  const before = observe();
  expect(before.prices.filter(p => p.minor !== null)).toHaveLength(10);
  expect(await migrateGamePrices(db, 'demo-game')).toMatchObject({ gameId: 'demo-game', status: 'migrated', series: 2, ignoredPoints: 0 });
  expect(finishPriceMigration(db)).toMatchObject({ global: true, deleted: 9 });
  expect(db.select().from(pricePoint).all()).toEqual([]);
  expect(observe()).toEqual(before);
  // Fehlstelle: ok am 20.10., aber kein Punkt — bleibt ohne Preis, mit Änderungszeile NULL.
  expect(marketPrice(db, { ...keys[0], day: '2026-10-20' })).toEqual({ minor: null, priceDay: '2026-10-20', hints: [] });
  const file = fileOf(db);
  expect(file.prepare("SELECT valid_from, value_minor FROM v_value WHERE source = 'cardmarket' ORDER BY valid_from").all()).toEqual([
    { valid_from: '2026-10-18', value_minor: 1000 }, { valid_from: '2026-10-20', value_minor: null }, { valid_from: '2026-10-22', value_minor: 1200 }]);
  // Alte Werte gelten als zugelassen; Zulassungen stehen nur als Abweichung, also keine Zeile (Spec §4.3, §4.5).
  expect(file.prepare('SELECT count(*) FROM price_admitted').pluck().get()).toBe(0);
  expect(file.prepare("SELECT from_day, to_day FROM v_coverage WHERE source = 'demo-source'").all()).toEqual([{ from_day: '2026-10-18', to_day: null }]);
  expect(file.prepare('SELECT count(*) FROM import_run').pluck().get()).toBe(12);
  expect(file.prepare("SELECT value FROM meta WHERE key = 'migrated_at'").pluck().get()).toBeTruthy();
  expect(meta(db, 'prices:migrated:demo-game')).toBeTruthy(); expect(meta(db, 'prices_migrated_at')).toBeTruthy();
});

async function setup() {
  const c = await collectionDb(tmp(), cleanup);
  c.db.delete(catalogPriceKey).run(); c.db.insert(catalogPriceKey).values({ itemId: c.item.id, variant: 'plain', source: 'cardmarket', externalId: 'used', field: 'trend' }).run();
  for (const day of ['2026-10-20', '2026-10-21', '2026-10-22']) c.db.insert(priceFetch).values({ source: 'cardmarket', gameId: 'demo-game', day, attemptedAt: `${day}T04:41:00Z`, status: 'ok' }).run();
  c.db.insert(pricePoint).values([{ source: 'cardmarket', externalId: 'used', field: 'trend', currency: 'EUR', day: '2026-10-20', valueMinor: 500 }, { source: 'cardmarket', externalId: 'used', field: 'trend', currency: 'EUR', day: '2026-10-22', valueMinor: 600 }]).run();
  await addEntry(c.a, { ...c.input, purchaseMinor: 200 }); ownedEarly(c.db);
  const price = (day: string) => marketPrice(c.db, { gameId: 'demo-game', source: 'cardmarket', externalId: 'used', field: 'trend', day });
  return { ...c, price };
}
const sentinel = (db: Db) => fileOf(db).prepare("INSERT INTO price_suspect (series_id, day, value_minor, counted_minor, reference) VALUES (999999, 20362, 1, 1, 'avg7')").run();
const sentinels = (db: Db) => fileOf(db).prepare('SELECT count(*) FROM price_suspect').pluck().get();

test('resumable at every boundary: without file marker transfer again, with file marker only verify, then empty', async () => {
  const { db, price } = await setup();
  const before = ['2026-10-20', '2026-10-21', '2026-10-22'].map(price);
  expect(before.map(p => p.minor)).toEqual([500, null, 600]);
  // Abbruch nach der Übertragung, vor dem Marker der Preisdatei: neu übertragen, ohne Reste.
  await migrateGamePrices(db, 'demo-game');
  fileOf(db).prepare("DELETE FROM meta WHERE key = 'migrated_at'").run(); db.delete(instanceMeta).where(eq(instanceMeta.key, 'prices:migrated:demo-game')).run();
  sentinel(db); expect(pricesMigrated(db, 'demo-game')).toBe(false);
  expect(await migrateGamePrices(db, 'demo-game')).toMatchObject({ status: 'migrated' }); expect(sentinels(db)).toBe(0);
  // Abbruch nach dem Marker der Preisdatei, vor dem der Hauptdatei: nur prüfen und markieren.
  db.delete(instanceMeta).where(eq(instanceMeta.key, 'prices:migrated:demo-game')).run(); sentinel(db);
  expect(await migrateGamePrices(db, 'demo-game')).toMatchObject({ status: 'verified' }); expect(sentinels(db)).toBe(1);
  expect(await migrateGamePrices(db, 'demo-game')).toMatchObject({ status: 'done' });
  expect(['2026-10-20', '2026-10-21', '2026-10-22'].map(price)).toEqual(before);
  // Abbruch nach dem globalen Marker, vor dem Leeren: nur leeren.
  db.insert(instanceMeta).values({ key: 'prices_migrated_at', value: 'synthetic' }).run();
  expect(db.select().from(pricePoint).all()).toHaveLength(2);
  expect(finishPriceMigration(db)).toEqual({ global: true, deleted: 2 });
  expect(finishPriceMigration(db)).toEqual({ global: true, deleted: 0 });
  expect(['2026-10-20', '2026-10-21', '2026-10-22'].map(price)).toEqual(before);
});

test('a verification mismatch sets no marker and the game keeps reading the old points', async () => {
  const { db, price } = await setup(); await migrateGamePrices(db, 'demo-game');
  db.delete(instanceMeta).where(eq(instanceMeta.key, 'prices:migrated:demo-game')).run();
  // Mit Marker der Preisdatei, aber abweichendem Inhalt: neu übertragen statt dauerhaft sperren (Gegenlesen PR #47, Befund 2).
  fileOf(db).prepare("UPDATE price_value SET value_minor = 1 WHERE day = unixepoch('2026-10-22') / 86400").run();
  expect(await migrateGamePrices(db, 'demo-game')).toMatchObject({ status: 'migrated' }); expect(price('2026-10-22').minor).toBe(600);
  // Bleibt die Abweichung auch nach der Übertragung, gibt es keinen Marker, und das Spiel liest weiter die alten Punkte.
  db.delete(instanceMeta).where(eq(instanceMeta.key, 'prices:migrated:demo-game')).run(); fileOf(db).prepare("DELETE FROM meta WHERE key = 'migrated_at'").run();
  const real = priceMigrate.writeMigration;
  vi.spyOn(priceMigrate, 'writeMigration').mockImplementation((file, input) => { const rows = real(file, input); file.prepare("UPDATE price_value SET value_minor = 1 WHERE day = unixepoch('2026-10-22') / 86400").run(); return rows; });
  await expect(migrateGamePrices(db, 'demo-game')).rejects.toThrow(/Abweichung/);
  expect(pricesMigrated(db, 'demo-game')).toBe(false); expect(price('2026-10-22').minor).toBe(600);
  expect(finishPriceMigration(db)).toMatchObject({ global: false, deleted: 0 });
});

test('global marker and emptying only after all games with points; meanwhile the moved game writes no old points', async () => {
  const { db, item, price } = await setup();
  db.insert(catalogGame).values({ id: 'pokemon', kind: 'full', enabled: false, updatedAt: 'now' }).onConflictDoNothing().run();
  db.insert(catalogItem).values({ ...item, id: 'other-game-item', gameId: 'pokemon', kind: 'sealed', setId: null, number: null, numberKey: null, variants: null, category: 'booster' }).run();
  db.insert(catalogPriceKey).values({ itemId: 'other-game-item', variant: '', source: 'cardmarket', externalId: 'p1', field: 'trend' }).run();
  db.insert(priceFetch).values({ source: 'cardmarket', gameId: 'pokemon', day: '2026-10-22', attemptedAt: 'now', status: 'ok' }).run();
  db.insert(pricePoint).values({ source: 'cardmarket', externalId: 'p1', field: 'trend', currency: 'EUR', day: '2026-10-22', valueMinor: 77 }).run();
  const source = { ...(await import('../../../../modules/sources/cardmarket')).cardmarket, priceGuideCreatedAt: () => null, async *priceGuide() { yield { externalId: 'used', fields: { trend: 7 } }; } };
  await syncPrices({ db, gameId: 'demo-game', sources: [source], now: new Date('2026-10-23T04:41:00Z'), signal: new AbortController().signal });
  expect(pricesMigrated(db, 'demo-game')).toBe(true); expect(pricesMigrated(db, 'pokemon')).toBe(false);
  expect(meta(db, 'prices_migrated_at')).toBeUndefined();
  expect(db.select().from(pricePoint).all().map(p => [p.externalId, p.day])).toEqual([['used', '2026-10-20'], ['used', '2026-10-22'], ['p1', '2026-10-22']]);
  expect(price('2026-10-23').minor).toBe(700);
  expect(marketPrice(db, { gameId: 'pokemon', source: 'cardmarket', externalId: 'p1', field: 'trend', day: '2026-10-22' }).minor).toBe(77);
  expect(await migrateGamePrices(db, 'pokemon')).toMatchObject({ status: 'migrated', series: 1 });
  expect(finishPriceMigration(db)).toEqual({ global: true, deleted: 3 });
  expect(marketPrice(db, { gameId: 'pokemon', source: 'cardmarket', externalId: 'p1', field: 'trend', day: '2026-10-22' }).minor).toBe(77);
});

test('without twice the old size the old points stay readable with a hint, no new legacy state; the app keeps working', async () => {
  const { db, a, price } = await setup();
  const source = { ...(await import('../../../../modules/sources/cardmarket')).cardmarket, priceGuideCreatedAt: () => null, async *priceGuide() { yield { externalId: 'used', fields: { trend: 8 } }; } };
  const sync = (freeBytes?: () => number) => syncPrices({ db, gameId: 'demo-game', sources: [source], now: new Date('2026-10-23T04:41:00Z'), signal: new AbortController().signal, freeBytes });
  const outcome = await sync(() => 1024);
  expect(outcome.migration).toMatchObject({ status: 'no-space' });
  expect(migrationBlocked(db)).toMatchObject({ gameId: 'demo-game', freeBytes: 1024 });
  expect(migrationBlocked(db)!.neededBytes).toBeGreaterThan(1024);
  expect(pricesMigrated(db, 'demo-game')).toBe(false);
  // Spec §4.5: solange nicht umgezogen, entstehen keine neuen Punkte und kein Abruf in der Hauptdatei; der Altadapter liest weiter.
  expect(outcome.sources.cardmarket).toMatchObject({ status: 'error', error: 'PRICES_MIGRATION_PENDING' });
  expect(db.select().from(pricePoint).where(eq(pricePoint.day, '2026-10-23')).all()).toEqual([]);
  expect(db.select().from(priceFetch).where(eq(priceFetch.day, '2026-10-23')).all()).toEqual([]);
  expect(price('2026-10-23').minor).toBe(600);
  expect((await collectionValue(a, {}, { now: new Date('2026-10-23T12:00:00Z') })).total.market.cardmarket.minor).toBe(600);
  expect((await sync()).migration).toMatchObject({ status: 'migrated' });
  expect(migrationBlocked(db)).toBeNull(); expect(price('2026-10-23').minor).toBe(800);
  expect(db.select().from(pricePoint).all()).toEqual([]);
});

test('move, then a changed price, then a refetch with NULL: value and today’s day state follow each step', async () => {
  const { db, a } = await setup(); let amount: number | null = 6;
  const source = { ...(await import('../../../../modules/sources/cardmarket')).cardmarket, priceGuideCreatedAt: () => null, async *priceGuide() { yield { externalId: 'used', fields: { trend: amount } }; } };
  const step = async (time: string) => {
    await syncPrices({ db, gameId: 'demo-game', sources: [source], now: new Date(time), signal: new AbortController().signal, timezone: 'UTC' });
    await snapshotAll(new Date(time), { db, timezone: 'UTC', maxAgeDays: 7 });
    const value = await collectionValue(a, {}, { now: new Date(time), timezone: 'UTC', maxAgeDays: 7 });
    const day = db.select().from(collectionSnapshot).where(and(eq(collectionSnapshot.userId, 'a'), eq(collectionSnapshot.day, time.slice(0, 10)), eq(collectionSnapshot.kind, 'card'))).get();
    return { basis: value.entries[0].basis, minor: value.entries[0].minor, market: day?.sources.cardmarket?.market_minor ?? null, fallback: day?.purchaseFallbackMinor };
  };
  expect(await step('2026-10-23T04:41:00Z')).toEqual({ basis: 'market', minor: 600, market: 600, fallback: 0 });
  amount = 9.5; expect(await step('2026-10-24T04:41:00Z')).toEqual({ basis: 'market', minor: 950, market: 950, fallback: 0 });
  amount = null; expect(await step('2026-10-24T09:00:00Z')).toEqual({ basis: 'purchase', minor: 200, market: null, fallback: 200 });
  const file = fileOf(db);
  expect(file.prepare("SELECT valid_from, value_minor FROM v_value WHERE valid_from >= '2026-10-22' ORDER BY valid_from").all()).toEqual([
    { valid_from: '2026-10-22', value_minor: 600 }, { valid_from: '2026-10-24', value_minor: null }]);
  expect(file.prepare('SELECT count(*) FROM price_admitted').pluck().get()).toBe(0);
});

// Gegenlesen PR #47, Befund 2: Scheitert der Hauptdatei-Marker einmal, schreibt syncPrices keine neuen Altpunkte und keinen
// price_fetch; der nächste Lauf prüft gegen die unveränderten Altdaten, markiert und importiert in die Preisdatei.
test('a failed main marker writes no new legacy state; the next run verifies, marks and imports', async () => {
  const { db, price } = await setup();
  const source = { ...(await import('../../../../modules/sources/cardmarket')).cardmarket, priceGuideCreatedAt: () => null, async *priceGuide() { yield { externalId: 'used', fields: { trend: 7 } }; } };
  const sync = () => syncPrices({ db, gameId: 'demo-game', sources: [source], now: new Date('2026-10-23T04:41:00Z'), signal: new AbortController().signal, timezone: 'UTC' });
  const spy = vi.spyOn(markers, 'markGameMigrated').mockImplementationOnce(() => { throw Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' }); });
  const first = await sync(); spy.mockRestore();
  expect(first.migration).toMatchObject({ status: 'error' }); expect(first.sources.cardmarket).toMatchObject({ status: 'error' });
  expect(db.select().from(pricePoint).where(eq(pricePoint.day, '2026-10-23')).all()).toEqual([]);
  expect(db.select().from(priceFetch).where(eq(priceFetch.day, '2026-10-23')).all()).toEqual([]);
  expect(pricesMigrated(db, 'demo-game')).toBe(false); expect(price('2026-10-22').minor).toBe(600);
  const second = await sync();
  expect(second.migration).toMatchObject({ status: 'verified' }); expect(second.sources.cardmarket).toMatchObject({ status: 'ok' });
  expect(pricesMigrated(db, 'demo-game')).toBe(true); expect(price('2026-10-23').minor).toBe(700);
});

test('with the file marker but changed old data, the move transfers again instead of blocking for good', async () => {
  const { db, price } = await setup(); await migrateGamePrices(db, 'demo-game');
  db.delete(instanceMeta).where(eq(instanceMeta.key, 'prices:migrated:demo-game')).run();
  // Ein älterer Stand des Programms schrieb danach noch einen Altpunkt samt Abruf.
  db.insert(priceFetch).values({ source: 'cardmarket', gameId: 'demo-game', day: '2026-10-23', attemptedAt: '2026-10-23T04:41:00Z', status: 'ok' }).run();
  db.insert(pricePoint).values({ source: 'cardmarket', externalId: 'used', field: 'trend', currency: 'EUR', day: '2026-10-23', valueMinor: 650 }).run();
  expect(await migrateGamePrices(db, 'demo-game')).toMatchObject({ status: 'migrated' });
  expect(pricesMigrated(db, 'demo-game')).toBe(true); expect(price('2026-10-23').minor).toBe(650);
});
