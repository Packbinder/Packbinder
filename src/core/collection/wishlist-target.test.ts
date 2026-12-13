import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { card, moduleFixture, setRecord } from '../../../tests/helpers/catalog';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { applyBatch, createApplyRun } from '../catalog/apply';
import { openPriceFileWrite, pricesDirFor } from '../db/prices/file';
import { catalogAlias, catalogItem, catalogPriceKey } from '../db/schema/catalog';
import { wishlistItem } from '../db/schema/collection';
import { runInTransaction } from '../db/tx';
import { exportCollection } from '../exchange/export';
import { importPlan } from '../exchange/import';
import type { ImportPlan } from '../exchange/import-plan';
import { restoreCollection } from '../exchange/restore';
import { priceAlerts, savePriceAlertSettings } from '../pricing/alerts';
import { accountCurrenciesSync, setAccountCurrenciesSync } from '../pricing/currency';
import { beginImport } from '../pricing/store/import';
import { markGlobalMigrated } from '../pricing/store/markers';
import { setPriceProfileSync, type PriceProfile } from '../pricing/visibility';
import { setSourceEnabled } from '../settings';
import { applyCatalogAlias } from '../userdata/instance/catalog-alias';
import { addMissingToWishlist, addWish, updateWish, wishlistView } from './wishlist';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());
const DAY = '2026-10-22'; const now = new Date('2026-10-22T12:00Z');

// Spec Preis-Hinweise §2: Karte 2 hat Normal 5,00 € und Reverse 2,00 €, Karte 3 nur Normal 10,00 € und 12,00 $, Karte 4 keinen Preis; die Box kostet 40,00 €.
async function setup(profile: PriceProfile = 'collector') {
  const d = await collectionDb(tmp(), cleanup);
  setPriceProfileSync(d.db, profile); markGlobalMigrated(d.db, now);
  applyBatch(d.db, createApplyRun(moduleFixture, { now }), [setRecord, ...[2, 3, 4].map(n => card({ number: String(n), nameEn: `Synthetic ${n}`, variants: ['plain', 'reverse'], sourceKeys: [{ source: 'demo-source', externalId: `card-${n}` }],
    priceKeys: [{ variant: 'plain', source: 'cardmarket', externalId: `c${n}`, field: 'trend' }, { variant: 'reverse', source: 'cardmarket', externalId: `c${n}`, field: 'trend-holo' }, { variant: 'plain', source: 'tcgcsv', externalId: `u${n}`, field: 'marketPrice' }] }))]);
  const item = (n: number) => d.db.select().from(catalogItem).where(eq(catalogItem.number, String(n))).get()!.id;
  d.db.insert(catalogPriceKey).values({ itemId: 'sealed-item', variant: '', source: 'cardmarket', externalId: 'box', field: 'trend' }).run();
  await setSourceEnabled(d.a, 'tcgcsv', true);
  const file = openPriceFileWrite(pricesDirFor(d.db), 'demo-game'); cleanup(() => file.close());
  const eur = beginImport(file, { source: 'cardmarket', scope: ['c2', 'c3', 'c4', 'box'].flatMap(externalId => ['trend', 'trend-holo'].map(field => ({ externalId, field, history: true }))) });
  eur.add('c2', { trend: 5, 'trend-holo': 2 }); eur.add('c3', { trend: 10 }); eur.add('box', { trend: 40 });
  eur.commit({ day: DAY, now, dataCreatedAt: null });
  const usd = beginImport(file, { source: 'tcgcsv', currency: 'USD', scope: ['u3'].map(externalId => ({ externalId, field: 'marketPrice', history: true })) });
  usd.add('u3', { marketPrice: 12 });
  usd.commit({ day: DAY, now, dataCreatedAt: null });
  const wish = async (itemId: string, variant: string | null, targetMinor: number | null, targetCurrency: string | null) => {
    const { wish: row } = await addWish(d.a, { itemId, variant });
    await updateWish(d.a, row.id, { variant, language: null, note: null, targetMinor, targetCurrency });
    return row.id;
  };
  const view = (ctx = d.a, query = {}) => wishlistView(ctx, { locale: 'de', ...query }, { now });
  const rowOf = async (id: string, query = {}) => (await view(d.a, query)).rows.find(r => r.id === id);
  return { ...d, item, wish, view, rowOf };
}

test('reached at the target and below, not above; always in the currency of the target', async () => {
  const d = await setup();
  const at = await d.wish(d.item(2), 'plain', 500, 'EUR');
  const below = await d.wish(d.item(3), 'plain', 1001, 'EUR');
  const above = await d.wish('sealed-item', null, 3999, 'EUR');
  expect((await d.rowOf(at))!.target).toEqual({ minor: 500, currency: 'EUR', priceMinor: 500, reached: true });
  expect((await d.rowOf(below))!.target).toEqual({ minor: 1001, currency: 'EUR', priceMinor: 1000, reached: true });
  expect((await d.rowOf(above))!.target).toEqual({ minor: 3999, currency: 'EUR', priceMinor: 4000, reached: false });
});

test('no price means no hint and never 0; a price in another currency does not count', async () => {
  const d = await setup();
  setAccountCurrenciesSync(d.a, ['EUR', 'USD']);
  const none = await d.wish(d.item(4), 'plain', 100, 'EUR');
  const otherCurrency = await d.wish(d.item(2), 'plain', 100_000, 'USD');
  const chosenWithoutPrice = await d.wish(d.item(3), 'reverse', 100_000, 'EUR');
  expect((await d.rowOf(none))!.target).toEqual({ minor: 100, currency: 'EUR', priceMinor: null, reached: false });
  expect((await d.rowOf(otherCurrency))!.target).toEqual({ minor: 100_000, currency: 'USD', priceMinor: null, reached: false });
  expect((await d.rowOf(chosenWithoutPrice))!.target).toEqual({ minor: 100_000, currency: 'EUR', priceMinor: null, reached: false });
});

test('without a chosen variant the lowest price decides', async () => {
  const d = await setup();
  const any = await d.wish(d.item(2), null, 200, 'EUR');
  expect((await d.rowOf(any))!.target).toEqual({ minor: 200, currency: 'EUR', priceMinor: 200, reached: true });
  await updateWish(d.a, any, { variant: null, language: null, note: null, targetMinor: 199, targetCurrency: 'EUR' });
  expect((await d.rowOf(any))!.target).toEqual({ minor: 199, currency: 'EUR', priceMinor: 200, reached: false });
  // Eine gewählte Variante zählt genau mit ihrem Preis.
  await updateWish(d.a, any, { variant: 'plain', language: null, note: null, targetMinor: 200, targetCurrency: 'EUR' });
  expect((await d.rowOf(any))!.target).toEqual({ minor: 200, currency: 'EUR', priceMinor: 500, reached: false });
});

test('only together and within the limits; the currency comes from the account', async () => {
  const d = await setup();
  const { wish } = await addWish(d.a, { itemId: d.item(2) });
  const patch = (targetMinor: number | null, targetCurrency: string | null) => ({ variant: null, language: null, note: null, targetMinor, targetCurrency });
  await expect(updateWish(d.a, wish.id, patch(100, null))).rejects.toMatchObject({ body: { code: 'INVALID_TARGET' } });
  await expect(updateWish(d.a, wish.id, patch(null, 'EUR'))).rejects.toMatchObject({ body: { code: 'INVALID_TARGET' } });
  for (const minor of [0, 10_000_001, 1.5, Number.NaN]) await expect(updateWish(d.a, wish.id, patch(minor, 'EUR'))).rejects.toMatchObject({ body: { code: 'INVALID_TARGET' } });
  await expect(updateWish(d.a, wish.id, patch(100, 'USD'))).rejects.toMatchObject({ body: { code: 'INVALID_CURRENCY' } });
  expect(d.db.select().from(wishlistItem).where(eq(wishlistItem.id, wish.id)).get()).toMatchObject({ targetMinor: null, targetCurrency: null });
  for (const minor of [1, 10_000_000]) await updateWish(d.a, wish.id, patch(minor, 'EUR'));
  expect(d.db.select().from(wishlistItem).where(eq(wishlistItem.id, wish.id)).get()).toMatchObject({ targetMinor: 10_000_000, targetCurrency: 'EUR' });
  // Ohne Angabe bleibt der Zielpreis; `null` nimmt ihn weg.
  await updateWish(d.a, wish.id, { variant: null, language: null, note: 'Synthetic' });
  expect(d.db.select().from(wishlistItem).where(eq(wishlistItem.id, wish.id)).get()).toMatchObject({ note: 'Synthetic', targetMinor: 10_000_000, targetCurrency: 'EUR' });
  await updateWish(d.a, wish.id, patch(null, null));
  expect(d.db.select().from(wishlistItem).where(eq(wishlistItem.id, wish.id)).get()).toMatchObject({ targetMinor: null, targetCurrency: null });
});

test('a change of the account currencies leaves the target currency; the hint keeps its currency and can be saved again', async () => {
  const d = await setup();
  setAccountCurrenciesSync(d.a, ['EUR', 'USD']);
  const id = await d.wish(d.item(3), 'plain', 1200, 'USD');
  setAccountCurrenciesSync(d.a, ['EUR']);
  expect(accountCurrenciesSync(d.a)).toEqual(['EUR']);
  const row = (await d.rowOf(id))!;
  expect(row.target).toEqual({ minor: 1200, currency: 'USD', priceMinor: 1200, reached: true });
  // Die Zeile zeigt weiter nur die Kontowährungen, und die Summe zählt den Dollar nicht.
  expect(Object.keys(row.prices)).toEqual(['EUR']);
  expect(Object.keys((await d.view()).totals)).toEqual(['EUR']);
  expect((await d.view()).sources.map(s => s.source).sort()).toEqual(['cardmarket', 'tcgcsv']);
  await expect(updateWish(d.a, id, { variant: 'plain', language: null, note: null, targetMinor: 1300, targetCurrency: 'USD' })).resolves.toMatchObject({ targetMinor: 1300, targetCurrency: 'USD' });
});

test('the filter shows only reached targets and the totals follow it', async () => {
  const d = await setup();
  const reached = await d.wish(d.item(2), 'plain', 500, 'EUR');
  await d.wish('sealed-item', null, 100, 'EUR');
  await addWish(d.a, { itemId: d.item(3), variant: 'plain' });
  expect((await d.view()).total).toBe(3);
  const filtered = await d.view(d.a, { reached: true });
  expect(filtered.rows.map(r => r.id)).toEqual([reached]);
  expect(filtered.total).toBe(1);
  expect(filtered.totals.EUR).toEqual({ minor: 500, priced: 1, unpriced: 0 });
});

test('profile hobby: no hint, and the view says that prices are missing', async () => {
  const d = await setup('hobby');
  const id = await d.wish(d.item(2), 'plain', 100_000, 'EUR');
  const view = await d.view();
  expect(view.catalogPrices).toBe(false);
  expect(view.rows.find(r => r.id === id)!.target).toEqual({ minor: 100_000, currency: 'EUR', priceMinor: null, reached: false });
  expect((await d.view(d.a, { reached: true })).rows).toEqual([]);
  await savePriceAlertSettings(d.a, { on: true, percent: 20, minMinor: 100 });
  expect((await priceAlerts(d.a, { today: DAY, timezone: 'UTC' })).targets).toEqual([]);
});

test('the alerts lead with a block of reached targets when switched on; nothing is read when off; only the own account counts', async () => {
  const d = await setup();
  const reached = await d.wish(d.item(2), null, 300, 'EUR');
  await d.wish('sealed-item', null, 100, 'EUR');
  await addWish(d.a, { itemId: d.item(3), variant: 'plain' });
  const opts = { today: DAY, timezone: 'UTC' };
  expect(await priceAlerts(d.a, opts)).toMatchObject({ on: false, count: 0, targets: [] });
  await savePriceAlertSettings(d.a, { on: true, percent: 20, minMinor: 100 });
  const view = await priceAlerts(d.a, opts);
  expect(view.count).toBe(1);
  expect(view.targets).toMatchObject([{ id: reached, targetMinor: 300, currency: 'EUR', priceMinor: 200, nameEn: 'Synthetic 2', kind: 'card' }]);
  expect(view.sources).toEqual([{ source: 'cardmarket', currency: 'EUR', priceDay: DAY }]);
  await savePriceAlertSettings(d.b, { on: true, percent: 20, minMinor: 100 });
  expect(await priceAlerts(d.b, opts)).toMatchObject({ on: true, count: 0, targets: [] });
});

test('export and restore carry the target and its currency, even if the account does not keep it; older exports stay readable', async () => {
  const d = await setup();
  setAccountCurrenciesSync(d.a, ['EUR', 'USD']);
  await d.wish(d.item(3), 'plain', 1200, 'USD');
  await addWish(d.a, { itemId: d.item(2), variant: 'plain' });
  const file = await exportCollection(d.a);
  expect(file.wishlist!.rows.find(r => r.itemId === d.item(3))).toMatchObject({ targetMinor: 1200, targetCurrency: 'USD' });
  expect(file.wishlist!.rows.find(r => r.itemId === d.item(2))).toMatchObject({ targetMinor: null, targetCurrency: null });
  setAccountCurrenciesSync(d.b, ['EUR']);
  await restoreCollection(d.b, JSON.stringify(file));
  const rows = d.db.select().from(wishlistItem).where(eq(wishlistItem.userId, 'b')).all();
  expect(rows.find(r => r.itemId === d.item(3))).toMatchObject({ targetMinor: 1200, targetCurrency: 'USD' });
  expect(rows.find(r => r.itemId === d.item(2))).toMatchObject({ targetMinor: null, targetCurrency: null });
  const older = structuredClone(file);
  for (const row of older.wishlist!.rows) { delete row.targetMinor; delete row.targetCurrency; }
  await restoreCollection(d.c, JSON.stringify(older));
  expect(d.db.select().from(wishlistItem).where(eq(wishlistItem.userId, 'c')).all().map(r => [r.targetMinor, r.targetCurrency])).toEqual([[null, null], [null, null]]);
});

test.each([
  ['half: amount only', { targetMinor: 100, targetCurrency: null }, 'INVALID_EXPORT'],
  ['half: currency only', { targetMinor: null, targetCurrency: 'EUR' }, 'INVALID_EXPORT'],
  ['below the limit', { targetMinor: 0, targetCurrency: 'EUR' }, 'INVALID_EXPORT'],
  ['above the limit', { targetMinor: 10_000_001, targetCurrency: 'EUR' }, 'INVALID_EXPORT'],
  ['unknown currency', { targetMinor: 100, targetCurrency: 'XXX' }, 'INVALID_CURRENCY'],
])('restore refuses a target with %s and changes nothing', async (_name, patch, code) => {
  const d = await setup();
  await d.wish(d.item(2), 'plain', 500, 'EUR');
  const file = await exportCollection(d.a);
  Object.assign(file.wishlist!.rows[0], patch);
  await expect(restoreCollection(d.b, JSON.stringify(file))).rejects.toMatchObject({ body: { code } });
  expect(d.db.select().from(wishlistItem).where(eq(wishlistItem.userId, 'b')).all()).toEqual([]);
});

test('two wishes meeting on restore: the older one stays with its target', async () => {
  const d = await setup();
  const first = await d.wish(d.item(2), 'plain', 500, 'EUR');
  const second = await d.wish(d.item(2), null, 900, 'EUR');
  d.db.update(wishlistItem).set({ createdAt: '2026-01-01T00:00:00.000Z' }).where(eq(wishlistItem.id, first)).run();
  d.db.update(wishlistItem).set({ createdAt: '2026-02-01T00:00:00.000Z' }).where(eq(wishlistItem.id, second)).run();
  const file = await exportCollection(d.a);
  file.wishlist!.rows.find(r => r.id === first)!.variant = 'not-here';
  await restoreCollection(d.b, JSON.stringify(file));
  expect(d.db.select().from(wishlistItem).where(eq(wishlistItem.userId, 'b')).all()).toMatchObject([{ variant: null, targetMinor: 500, targetCurrency: 'EUR' }]);
});

test('a register alias keeps the target; on a double the older wish stays with its own target', async () => {
  const d = await setup();
  const target = d.item(3); const old = d.item(2);
  const insert = (id: string, itemId: string, variant: string, createdAt: string, targetMinor: number | null) =>
    d.db.insert(wishlistItem).values({ id, userId: 'a', itemId, variant, createdAt, targetMinor, targetCurrency: targetMinor === null ? null : 'EUR' }).run();
  insert('moved', old, 'reverse', '2026-01-01T00:00:00.000Z', 700);
  insert('older', old, 'plain', '2026-01-01T00:00:00.000Z', null);
  insert('newer', target, 'plain', '2026-02-01T00:00:00.000Z', 900);
  expect(runInTransaction(d.db, tx => applyCatalogAlias(tx, 'demo-game', '20261101.1', { oldId: old, newId: target, reason: 'synthetic', createdAt: '2026-11-01T00:00:00.000Z' }))).toBe(true);
  expect(d.db.select().from(catalogAlias).all()).toHaveLength(1);
  const rows = d.db.select().from(wishlistItem).where(eq(wishlistItem.itemId, target)).all().map(r => [r.id, r.variant, r.targetMinor, r.targetCurrency]).sort();
  expect(rows).toEqual([['moved', 'reverse', 700, 'EUR'], ['older', 'plain', null, null]]);
});

test('replacing an import keeps wishes with their target', async () => {
  const d = await setup();
  const plan = (note: string): ImportPlan => ({ folders: [], ownProducts: [], entries: [{ itemId: d.item(2), ownProductRef: null, quantity: 1, language: 'en', variant: 'plain', condition: 'NM', purchaseMinor: 150, purchaseCurrency: 'EUR', purchaseDate: null, folderRef: null, note }] });
  const { wish } = await addWish(d.c, { itemId: d.item(3) });
  await updateWish(d.c, wish.id, { variant: null, language: null, note: null, targetMinor: 500, targetCurrency: 'EUR' });
  await importPlan(d.c, plan('first'), { marker: 'synthetic-import:first' });
  expect((await importPlan(d.c, plan('second'), { marker: 'synthetic-import:second', replace: {} })).status).toBe('replaced');
  expect(d.db.select().from(wishlistItem).where(eq(wishlistItem.userId, 'c')).all()).toMatchObject([{ targetMinor: 500, targetCurrency: 'EUR' }]);
});

test('the master button replaces a plain wish, but none with a target', async () => {
  const d = await setup();
  const kept = await d.wish(d.item(2), null, 500, 'EUR');
  const { wish: plain } = await addWish(d.a, { itemId: d.item(3) });
  const result = await addMissingToWishlist(d.a, { gameId: 'demo-game', setId: d.db.select().from(catalogItem).where(eq(catalogItem.id, d.item(2))).get()!.setId!, master: true });
  expect(result.added).toBeGreaterThan(0);
  const rows = d.db.select().from(wishlistItem).where(eq(wishlistItem.userId, 'a')).all();
  expect(rows.find(r => r.id === kept)).toMatchObject({ targetMinor: 500, targetCurrency: 'EUR' });
  expect(rows.find(r => r.id === plain.id)).toBeUndefined();
});
