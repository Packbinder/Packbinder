import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../../tests/helpers/collection';
import { priceViews } from '../../../../tests/helpers/price-file';
import { useCleanup, useTmpDir } from '../../../../tests/helpers/tmp';
import { cardmarket } from '../../../../modules/sources/cardmarket';
import { openPriceFileRead, priceFileBytes, pricesDirFor } from '../../db/prices/file';
import { closePriceFiles } from '../../db/prices/files';
import { catalogItem, catalogPriceKey } from '../../db/schema/catalog';
import { collectionEntry } from '../../db/schema/collection';
import { syncPrices } from '../import';
import { itemPriceHistory, setPriceProfileSync } from '../visibility';
import { localFileRelease } from './files';
import { outsideScopeBytes, pruneOutsideScope } from './prune';

// Spec Preise §2 „Profilwechsel abwärts“: Rückfrage mit Größe, Löschen außerhalb des neuen Umfangs nur auf Bestätigung.
const tmp = useTmpDir(); const cleanup = useCleanup(); afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

async function proInstance() {
  const c = await collectionDb(tmp(), cleanup); const { db, item } = c; const dir = pricesDirFor(db); cleanup(() => closePriceFiles(dir));
  db.delete(catalogPriceKey).run();
  const others = Array.from({ length: 300 }, (_, n) => `o${n}`);
  db.insert(catalogItem).values(others.map(id => ({ ...item, id, number: id, numberKey: id, slug: `synthetic-${id}`, nameEn: `Synthetic ${id}`, nameSearch: `synthetic ${id}` }))).run();
  db.insert(catalogPriceKey).values([
    { itemId: item.id, variant: 'plain', source: 'cardmarket', externalId: 'p1', field: 'trend' },
    { itemId: item.id, variant: 'reverse', source: 'cardmarket', externalId: 'p1', field: 'trend-holo' },
    ...others.map(id => ({ itemId: id, variant: 'plain', source: 'cardmarket', externalId: id, field: 'trend' })),
  ]).run();
  db.insert(collectionEntry).values({ id: 'a-plain', userId: 'a', itemId: item.id, quantity: 1, language: 'en', condition: 'NM', variant: 'plain', ownedSince: '2026-10-31T00:00:00.000Z', createdAt: '2026-10-31T00:00:00.000Z', updatedAt: 'now' }).run();
  let n = 0;
  const source = { ...cardmarket, async *priceGuide() {
    for (const id of ['p1', ...others]) yield { externalId: id, fields: { trend: 1 + n, 'trend-holo': 2 + n, avg30: 1 + n, avg7: 1 + n } };
  }, priceGuideCreatedAt: () => '2026-11-01T02:00:00+0100' };
  setPriceProfileSync(db, 'pro');
  for (n = 1; n <= 3; n++) await syncPrices({ db, gameId: 'demo-game', now: new Date(`2026-11-0${n}T06:00:00Z`), timezone: 'UTC', sources: [source], signal: new AbortController().signal });
  const views = () => { const file = priceViews(openPriceFileRead(dir, 'demo-game')!); cleanup(() => file.close()); return file; };
  const history = () => itemPriceHistory(c.a, item.id, 'plain', { now: new Date('2026-11-03T12:00:00Z'), timezone: 'UTC' });
  return { ...c, dir, views, history };
}

test('collector keeps every current value and only the needed history; hobby keeps the needed series with their references', async () => {
  // Normalfall: die Abrufe liegen in der Vergangenheit. Der eigene Verlauf beginnt beim ersten Abruf nach `ownedSince` (fest gesetzt).
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-15T12:00:00Z') });
  const { db, dir, views, history } = await proInstance();
  const own = history(); expect(own?.series[0].points).toHaveLength(3);
  setPriceProfileSync(db, 'collector');
  const estimate = outsideScopeBytes(db, dir, 'collector');
  expect(estimate).toEqual([{ gameId: 'demo-game', bytes: expect.any(Number) }]); expect(estimate[0].bytes).toBeGreaterThan(0);
  const before = priceFileBytes(dir, 'demo-game')!;
  const freed = await pruneOutsideScope(db, dir, 'collector', localFileRelease(dir));
  expect(freed.games[0].bytes).toBe(before - priceFileBytes(dir, 'demo-game')!);
  expect(freed.games[0].bytes).toBeGreaterThan(0);
  let file = views();
  expect(file.prepare('SELECT DISTINCT external_id, field FROM v_value').all()).toEqual([{ external_id: 'p1', field: 'trend' }]);
  expect(file.prepare('SELECT count(*) FROM v_current').pluck().get()).toBe(301 * 3 + 1);
  expect(history()).toEqual(own);

  setPriceProfileSync(db, 'hobby');
  expect(outsideScopeBytes(db, dir, 'hobby')[0].bytes).toBeGreaterThan(0);
  await pruneOutsideScope(db, dir, 'hobby', localFileRelease(dir));
  file = views();
  expect(file.prepare('SELECT external_id, field FROM v_current ORDER BY field').all()).toEqual([
    { external_id: 'p1', field: 'avg30' }, { external_id: 'p1', field: 'avg7' }, { external_id: 'p1', field: 'trend' }]);
  expect(file.prepare('SELECT count(*) FROM price_series').pluck().get()).toBe(3);
  expect(history()).toEqual(own);
  // Nach dem Löschen ist nichts mehr außerhalb; der nächste Abruf im Umfang läuft weiter.
  expect(outsideScopeBytes(db, dir, 'hobby')).toEqual([{ gameId: 'demo-game', bytes: 0 }]);
});

test('pro has nothing outside its scope; without a price file there is nothing to estimate or prune', async () => {
  const { db, dir } = await proInstance();
  expect(outsideScopeBytes(db, dir, 'pro')).toEqual([]);
  expect(await pruneOutsideScope(db, dir, 'pro', localFileRelease(dir))).toEqual({ games: [] });
  const empty = await collectionDb(tmp(), cleanup);
  expect(outsideScopeBytes(empty.db, pricesDirFor(empty.db), 'hobby')).toEqual([]);
  expect(await pruneOutsideScope(empty.db, pricesDirFor(empty.db), 'hobby', localFileRelease(pricesDirFor(empty.db)))).toEqual({ games: [] });
});
