import { eq } from 'drizzle-orm';
import { expect, test, vi } from 'vitest';
import { catalogDb, card, moduleFixture, setRecord } from '../../../tests/helpers/catalog';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { applyBatch, createApplyRun } from '../catalog/apply';
import { catalogGame } from '../db/schema/catalog';
import { openPriceFileRead, pricesDirFor } from '../db/prices/file';
import { priceFetch, pricePoint } from '../db/schema/pricing';
import { pricesMigrated } from './store/markers';
import { withPriceRead } from './store/read';
import { E2E_PRICE_DAYS, seedE2EPrices } from './e2e-prices';
import { collectionDb } from '../../../tests/helpers/collection';
import { addEntry } from '../collection/commands';
import { catalogItem } from '../db/schema/catalog';
import { seedE2ECatalog } from '../e2e-seed';
import { setSourceEnabled } from '../settings';
import { calendarDay } from './import';
import { collectionValue } from './value';

const tmp = useTmpDir(); const cleanup = useCleanup();
const GAME = moduleFixture.manifest.id;

async function setup() {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const db = await catalogDb(tmp(), cleanup);
  applyBatch(db, createApplyRun(moduleFixture, { now: new Date('2026-09-01T12:00:00Z') }), [setRecord, card()]);
  db.update(catalogGame).set({ enabled: false }).where(eq(catalogGame.id, GAME)).run();
  return db;
}

test('synthetic prices for every price key of the game go through the price-file import, with gaps and days with the source off', async () => {
  const db = await setup();
  const result = await seedE2EPrices(db, { games: [GAME], today: '2026-10-22' });
  expect(result).toEqual({ pricePoints: E2E_PRICE_DAYS - 4, gapDays: 2, offDays: 2 });
  // Nichts mehr in price_point; das Spiel liest über seine Preisdatei.
  expect(db.select().from(pricePoint).all()).toEqual([]);
  expect(pricesMigrated(db, GAME)).toBe(true);
  const key = { gameId: GAME, source: 'cardmarket', externalId: '100', field: 'trend' };
  const read = (day: string) => withPriceRead(db, { day, maxAgeDays: 7 }, r => ({ at: r.admitted(key), history: r.history(key) }));
  const today = read('2026-10-22');
  expect(today.at).toMatchObject({ priceDay: '2026-10-22', hints: [] });
  expect(today.at.minor! > 0 && today.at.minor! < 10_000).toBe(true);
  expect(today.history.periods).toEqual([{ from: '2026-09-23', to: null }]);
  expect(today.history.points[0].day).toBe('2026-09-23');
  const file = openPriceFileRead(pricesDirFor(db), GAME)!; cleanup(() => file.close());
  const runs = file.prepare('SELECT day, status FROM import_run ORDER BY day').all() as { day: string; status: string }[];
  expect(runs).toHaveLength(E2E_PRICE_DAYS - 2);
  expect(runs.filter(r => r.status === 'off')).toHaveLength(2);
  // Ein Tag „Quelle aus“ zeigt keinen Wert, wie zuvor.
  expect(read(runs.find(r => r.status === 'off')!.day).at).toMatchObject({ minor: null, hints: ['source-off'] });
  // price_fetch spiegelt die Abrufe für Protokoll und Anzeige.
  expect(db.select().from(priceFetch).all()).toHaveLength(E2E_PRICE_DAYS - 2);
  // Posten legt ein E2E-Lauf erst nach dem Seed an, zu jeder Uhrzeit: Der heutige ok-Abruf liegt nach jedem Besitzbeginn
  // des Tages, sonst bleibt der Marktwert leer (CI-Lauf 40162611167, ab 05:17Z rot).
  const okRuns = withPriceRead(db, { day: '2026-10-22', maxAgeDays: 7 }, r => r.okRuns(key));
  expect(okRuns.filter(run => run.day === '2026-10-22' && run.at >= '2026-10-22T23:59:59.000Z')).toHaveLength(1);
  // Idempotent: ein zweiter Start ändert nichts.
  const before = file.prepare('SELECT * FROM price_value ORDER BY series_id, day').all();
  expect(await seedE2EPrices(db, { games: [GAME], today: '2026-10-22' })).toEqual(result);
  expect(file.prepare('SELECT * FROM price_value ORDER BY series_id, day').all()).toEqual(before);
});

test('without price keys nothing is written', async () => {
  const db = await setup();
  expect(await seedE2EPrices(db, { games: ['unknown-game'], today: '2026-10-22' })).toEqual({ pricePoints: 0, gapDays: 0, offDays: 0 });
  expect(db.select().from(pricePoint).all()).toEqual([]);
  expect(openPriceFileRead(pricesDirFor(db), 'unknown-game')).toBeNull();
});

// Plan Preise T4.7a: die E2E-Probekarten haben einen synthetischen TCGCSV-Schlüssel; mit eingeschaltetem TCGCSV hat ein englischer
// Posten einen USD-Marktwert neben EUR.
test('E2E sample cards get USD prices; with TCGCSV on an English entry is valued in EUR and USD', async () => {
  const dir = tmp(); const c = await collectionDb(dir, cleanup);
  await seedE2ECatalog(c.db, { games: [GAME], dataDir: dir });
  const today = calendarDay(new Date(), 'Europe/Berlin');
  await seedE2EPrices(c.db, { games: [GAME], today });
  await setSourceEnabled(c.a, 'tcgcsv', true);
  const item = c.db.select().from(catalogItem).where(eq(catalogItem.nameEn, 'Sample Card 1')).get()!;
  await addEntry(c.a, { itemId: item.id, quantity: 1, language: 'en', variant: 'plain', condition: 'NM', purchaseMinor: 1200, purchaseCurrency: 'USD' });
  const value = await collectionValue(c.a, {}, { timezone: 'Europe/Berlin' });
  expect(value.byCurrency.EUR.entries[0]).toMatchObject({ basis: 'market', source: 'cardmarket' });
  expect(value.byCurrency.USD.entries[0]).toMatchObject({ basis: 'market', source: 'tcgcsv' });
});

// Der Preisabruf der Ersteinrichtung vermerkt heute „aus“ für TCGCSV; ein zweiter Seed setzt den Tag wieder als ok (nur E2E).
test('a second seed after a run with the source off restores today, other sources stay untouched', async () => {
  const dir = tmp(); const { db } = await collectionDb(dir, cleanup);
  await seedE2ECatalog(db, { games: [GAME], dataDir: dir });
  const today = '2026-10-22';
  await seedE2EPrices(db, { games: [GAME], today });
  const file = openPriceFileRead(pricesDirFor(db), GAME)!; cleanup(() => file.close());
  const before = file.prepare("SELECT * FROM import_run WHERE source = 'cardmarket' ORDER BY day").all();
  const { openPriceFileWrite } = await import('../db/prices/file');
  const { recordImportFailure } = await import('./store/import');
  const write = openPriceFileWrite(pricesDirFor(db), GAME);
  recordImportFailure(write, { source: 'tcgcsv', day: today, now: new Date(`${today}T10:00:00Z`), status: 'off', error: null }); write.close();
  await seedE2EPrices(db, { games: [GAME], today });
  expect(file.prepare("SELECT status FROM import_run WHERE source = 'tcgcsv' AND day = ?").get(today)).toEqual({ status: 'ok' });
  expect(file.prepare("SELECT * FROM import_run WHERE source = 'cardmarket' ORDER BY day").all()).toEqual(before);
});
