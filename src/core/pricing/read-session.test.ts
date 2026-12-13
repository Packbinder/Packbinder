import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { collectionDb, ownedEarly } from '../../../tests/helpers/collection';
import { moduleFixture } from '../../../tests/helpers/catalog';
import * as modules from '../modules/games';
import * as priceSql from '../db/prices/read';
import { openPriceFileWrite, pricesDirFor, type PriceDb } from '../db/prices/file';
import { catalogItem, catalogPriceKey } from '../db/schema/catalog';
import { collectionSnapshot } from '../db/schema/pricing';
import { addEntry } from '../collection/commands';
import { listEntryRows } from '../collection/repo/list';
import { beginImport } from './store/import';
import { markGlobalMigrated } from './store/markers';
import { catalogPrices, collectionValue } from './value';
import { snapshotAll } from './snapshot';
const tmp = useTmpDir(); const cleanup = useCleanup(); afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
const now = new Date('2026-10-22T12:00Z'); const opts = { now, timezone: 'UTC', maxAgeDays: 7 };
const scope = [{ externalId: 'card', field: 'trend' }, { externalId: 'box', field: 'trend' }];
function publish(file: PriceDb, day: string, euro: number) {
  const job = beginImport(file, { source: 'cardmarket', scope }); job.add('card', { trend: euro }); job.add('box', { trend: euro });
  job.commit({ day, now: new Date(`${day}T06:41:00Z`), dataCreatedAt: null });
}

// Spec Preise §4.2 „Ein Stand je Berechnung“: zwei Posten, zwei Reihen derselben Preisdatei; zwischen dem ersten und dem
// zweiten Wert veröffentlicht ein Import einen neuen Tag. Jede Berechnung sieht trotzdem nur den alten Stand.
async function setup() {
  const c = await collectionDb(tmp(), cleanup);
  vi.spyOn(modules, 'gameModules').mockReturnValue([{ ...moduleFixture, manifest: { ...moduleFixture.manifest,
    priceKeys: { plain: [{ source: 'cardmarket', field: 'trend' }] }, sealedPriceKeys: [{ source: 'cardmarket', field: 'trend' }] } }]);
  c.db.delete(catalogPriceKey).run();
  c.db.insert(catalogPriceKey).values([
    { itemId: c.item.id, variant: 'plain', source: 'cardmarket', externalId: 'card', field: 'trend' },
    { itemId: 'sealed-item', variant: '', source: 'cardmarket', externalId: 'box', field: 'trend' },
  ]).run();
  markGlobalMigrated(c.db, now);
  const file = openPriceFileWrite(pricesDirFor(c.db), 'demo-game'); cleanup(() => file.close());
  publish(file, '2026-10-21', 1);
  await addEntry(c.a, c.input);
  const sealed = c.db.select().from(catalogItem).where(eq(catalogItem.id, 'sealed-item')).get()!;
  await addEntry(c.a, { itemId: sealed.id, quantity: 1, language: 'en', variant: null, condition: 'sealed' });
  ownedEarly(c.db);
  // Nach dem ersten gelesenen Wert committet der Worker den 22.10. mit 9 €.
  const real = priceSql.readStatements; let fired = false;
  vi.spyOn(priceSql, 'readStatements').mockImplementation(db => {
    const statements = real(db);
    return { ...statements, valueAt(...args) { const row = statements.valueAt(...args); if (!fired) { fired = true; publish(file, '2026-10-22', 9); } return row; } };
  });
  return { ...c, file, disarm: () => { fired = true; } };
}

test('collection value and the entry list read one price state per computation', async () => {
  const { a, disarm } = await setup();
  const value = await collectionValue(a, {}, opts);
  expect(value.entries.map(e => [e.minor, e.priceDay])).toEqual([[100, '2026-10-21'], [100, '2026-10-21']]);
  expect(value.total.market.cardmarket).toEqual({ minor: 200, pieces: 2 });
  // Die Liste rechnet über dieselbe Berechnung; nach dem Commit sieht die nächste Berechnung den 22.10. vollständig.
  disarm();
  expect((await listEntryRows(a, { kind: 'card' }, opts)).rows.map(r => r.valueMinor)).toEqual([900]);
});

test('catalog prices read one price state per page', async () => {
  const { a, item } = await setup();
  const prices = await catalogPrices(a, [item.id, 'sealed-item'], opts);
  expect([...prices.values()].flat().map(p => [p.minor, p.priceDay])).toEqual([[100, '2026-10-21'], [100, '2026-10-21']]);
});

test('the day state of an account reads one price state', async () => {
  const { db } = await setup();
  await snapshotAll(now, { db, timezone: 'UTC', maxAgeDays: 7 });
  const rows = db.select().from(collectionSnapshot).where(eq(collectionSnapshot.userId, 'a')).all();
  expect(rows.map(r => [r.kind, r.sources.cardmarket?.market_minor, r.priceDay]).sort()).toEqual([['card', 100, '2026-10-21'], ['sealed', 100, '2026-10-21']]);
});
