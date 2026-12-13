import { resolve } from 'node:path';
import { expect, test } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { testAddon } from '../../../tests/fixtures/addons/test-addon';
import { registerAddonForTests, initializeAddons, setAddonEnabled } from './host';
import { createAddonApi } from '../../../tests/helpers/addons';
import { catalogItem, catalogPriceKey } from '../db/schema/catalog';
import { collectionEntry } from '../db/schema/collection';
import { priceFetch, pricePoint } from '../db/schema/pricing';
import { addEntry } from '../collection/commands';
import { openPriceFileWrite, pricesDirFor } from '../db/prices/file';
import { beginImport } from '../pricing/store/import';
import { markGlobalMigrated } from '../pricing/store/markers';
const tmp = useTmpDir(); const cleanup = useCleanup();
test('addon price points reveal only the held item and variant of its own account', async () => {
  const d = await collectionDb(tmp(), cleanup);
  registerAddonForTests(testAddon, resolve('tests/fixtures/addons/test-addon/drizzle')); await initializeAddons(d.db); await setAddonEnabled(d.a, 'test', true);
  d.db.insert(catalogItem).values({ ...d.item, id: 'second', number: '99', numberKey: '99' }).run();
  d.db.delete(catalogPriceKey).run();
  d.db.insert(catalogPriceKey).values([
    { itemId: d.item.id, variant: 'plain', source: 'demo-source', externalId: 'own-key', field: 'trend' },
    { itemId: 'second', variant: 'plain', source: 'demo-source', externalId: 'foreign-key', field: 'trend' },
    { itemId: d.item.id, variant: 'reverse', source: 'cardmarket', externalId: 'other-variant', field: 'trend-holo' },
  ]).run();
  d.db.insert(pricePoint).values([['demo-source', 'own-key', 'trend'], ['demo-source', 'foreign-key', 'trend'], ['cardmarket', 'other-variant', 'trend-holo']]
    .map(([source, externalId, field], i) => ({ source, externalId, field, currency: 'EUR', day: '2026-10-21', valueMinor: 100 + i }))).run();
  d.db.insert(priceFetch).values(['demo-source', 'cardmarket'].map(source => ({ source, gameId: d.item.gameId, day: '2026-10-21', attemptedAt: '2026-10-21T06:41:00.000Z', status: 'ok' as const }))).run();
  await addEntry(d.a, d.input); await addEntry(d.b, { ...d.input, itemId: 'second' });
  // Besitz vor dem Abruf (Altadapter, Spiel noch nicht umgezogen).
  d.db.update(collectionEntry).set({ ownedSince: '2026-10-20T00:00:00.000Z' }).run();
  expect((await createAddonApi('test', d.a).pricePoints!()).map(p => p.externalId)).toEqual(['own-key']);
});

test('after the move the addon reads change points from the price file, NULL ends a market price', async () => {
  const d = await collectionDb(tmp(), cleanup);
  registerAddonForTests(testAddon, resolve('tests/fixtures/addons/test-addon/drizzle')); await initializeAddons(d.db); await setAddonEnabled(d.a, 'test', true);
  d.db.delete(catalogPriceKey).run();
  d.db.insert(catalogPriceKey).values({ itemId: d.item.id, variant: 'plain', source: 'demo-source', externalId: 'own-key', field: 'trend' }).run();
  markGlobalMigrated(d.db, new Date());
  const file = openPriceFileWrite(pricesDirFor(d.db), d.item.gameId); cleanup(() => file.close());
  const scope = [{ externalId: 'own-key', field: 'trend' }, { externalId: 'foreign-key', field: 'trend' }];
  for (const [day, trend] of [['2026-10-19', 1], ['2026-10-20', 1], ['2026-10-21', null]] as const) {
    const job = beginImport(file, { source: 'demo-source', scope }); job.add('own-key', { trend }); job.add('foreign-key', { trend: 5 });
    job.commit({ day, now: new Date(`${day}T06:41:00Z`), dataCreatedAt: null });
  }
  await addEntry(d.a, d.input); await addEntry(d.a, { ...d.input, condition: 'EX' });
  d.db.update(collectionEntry).set({ ownedSince: '2026-10-18T00:00:00.000Z' }).run(); // Besitz vor den Abrufen
  expect(await createAddonApi('test', d.a).pricePoints!()).toEqual([
    { source: 'demo-source', externalId: 'own-key', field: 'trend', currency: 'EUR', day: '2026-10-19', valueMinor: 100 },
    { source: 'demo-source', externalId: 'own-key', field: 'trend', currency: 'EUR', day: '2026-10-21', valueMinor: null },
  ]);
});

// Nachbesserung 2, medium 3: dieselbe Sichtbarkeit wie itemPriceHistory, also auch das Abschneiden ab dem Besitzbeginn.
test('addon price points start with the own possession, like the price history', async () => {
  const d = await collectionDb(tmp(), cleanup);
  registerAddonForTests(testAddon, resolve('tests/fixtures/addons/test-addon/drizzle')); await initializeAddons(d.db); await setAddonEnabled(d.a, 'test', true);
  d.db.delete(catalogPriceKey).run();
  d.db.insert(catalogPriceKey).values({ itemId: d.item.id, variant: 'plain', source: 'demo-source', externalId: 'own-key', field: 'trend' }).run();
  markGlobalMigrated(d.db, new Date());
  const file = openPriceFileWrite(pricesDirFor(d.db), d.item.gameId); cleanup(() => file.close());
  const imports = (days: [string, number][]) => { for (const [day, trend] of days) {
    const job = beginImport(file, { source: 'demo-source', scope: [{ externalId: 'own-key', field: 'trend' }] }); job.add('own-key', { trend });
    job.commit({ day, now: new Date(`${day}T06:41:00Z`), dataCreatedAt: null });
  } };
  d.db.insert(collectionEntry).values({ id: 'b-entry', userId: 'b', itemId: d.item.id, quantity: 1, language: 'en', condition: 'NM', variant: 'plain', createdAt: '2026-10-20T00:00:00.000Z', updatedAt: 'now', ownedSince: '2026-10-20T00:00:00.000Z' }).run();
  imports([['2026-10-21', 1], ['2026-10-22', 2], ['2026-10-23', 3]]);
  d.db.insert(collectionEntry).values({ id: 'a-entry', userId: 'a', itemId: d.item.id, quantity: 1, language: 'en', condition: 'NM', variant: 'plain', createdAt: '2026-10-23T12:00:00.000Z', updatedAt: 'now', ownedSince: '2026-10-23T12:00:00.000Z' }).run();
  imports([['2026-10-24', 3]]);
  expect(await createAddonApi('test', d.a).pricePoints!()).toEqual([
    { source: 'demo-source', externalId: 'own-key', field: 'trend', currency: 'EUR', day: '2026-10-24', valueMinor: 300 },
  ]);
});
