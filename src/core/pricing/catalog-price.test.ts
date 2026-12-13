import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { collectionDb } from '../../../tests/helpers/collection';
import { moduleFixture } from '../../../tests/helpers/catalog';
import * as modules from '../modules/games';
import { addEntry, deleteEntry } from '../collection/commands';
import { catalogItem, catalogPriceKey } from '../db/schema/catalog';
import { priceFetch, pricePoint } from '../db/schema/pricing';
import { setSourceEnabled } from '../settings';
import { setPriceProfileSync, type PriceProfile } from './visibility';
import { catalogPrices } from './value';
const tmp = useTmpDir(); const cleanup = useCleanup(); afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
const now = new Date('2026-10-22T12:00Z');

// Preisumfang „nur Bestand“ (Nachtrag Katalog-Ansicht, T2.4): Hobby nur eigene (Objekt, Variante); Sammler und Pro
// zusätzlich fremde über den aktuellen Stand der Preisdatei (`price_current`).
async function setup() {
  const c = await collectionDb(tmp(), cleanup);
  vi.spyOn(modules, 'gameModules').mockReturnValue([{ ...moduleFixture, manifest: { ...moduleFixture.manifest,
    variants: [...moduleFixture.manifest.variants, { id: 'foil', names: { de: 'Foil', en: 'Foil' } }],
    priceKeys: { plain: [{ source: 'cardmarket', field: 'trend' }], foil: [{ source: 'cardmarket', field: 'trend-foil' }] } } }]);
  c.db.update(catalogItem).set({ variants: ['plain', 'foil'] }).where(eq(catalogItem.id, c.item.id)).run();
  c.db.delete(catalogPriceKey).run();
  c.db.insert(catalogPriceKey).values([
    { itemId: c.item.id, variant: 'plain', source: 'cardmarket', externalId: 'card', field: 'trend' },
    { itemId: c.item.id, variant: 'foil', source: 'cardmarket', externalId: 'card', field: 'trend-foil' },
    { itemId: 'sealed-item', variant: '', source: 'cardmarket', externalId: 'box', field: 'trend' },
  ]).run();
  c.db.insert(priceFetch).values({ source: 'cardmarket', gameId: 'demo-game', day: '2026-10-22', attemptedAt: 'now', status: 'ok' }).run();
  c.db.insert(pricePoint).values([
    { source: 'cardmarket', externalId: 'card', field: 'trend', currency: 'EUR', day: '2026-10-22', valueMinor: 500 },
    { source: 'cardmarket', externalId: 'card', field: 'trend-foil', currency: 'EUR', day: '2026-10-22', valueMinor: 900 },
    { source: 'cardmarket', externalId: 'box', field: 'trend', currency: 'EUR', day: '2026-10-22', valueMinor: 4000 },
  ]).run();
  const prices = (ctx = c.a, opts = {}) => catalogPrices(ctx, [c.item.id, 'sealed-item'], { now, ...opts });
  const profile = async (p: PriceProfile) => setPriceProfileSync(c.db, p);
  return { ...c, prices, profile };
}

test('only the owned variant of the owned object gets a unit price; another account’s object and variant change nothing', async () => {
  const { a, b, input, prices } = await setup();
  expect(await prices()).toEqual(new Map());
  await addEntry(a, { ...input, quantity: 3 });
  const own = new Map([[input.itemId, [{ variant: 'plain', minor: 500, currency: 'EUR', source: 'cardmarket', attribution: { de: 'Preisdaten: Cardmarket', en: 'Price data: Cardmarket' }, priceDay: '2026-10-22' }]]]);
  expect(await prices()).toEqual(own);
  await addEntry(b, { ...input, variant: 'foil' });
  await addEntry(b, { itemId: 'sealed-item', quantity: 1, language: 'en', condition: 'sealed' });
  expect(await prices()).toEqual(own);
  expect((await prices(b)).get(input.itemId)).toEqual([expect.objectContaining({ variant: 'foil', minor: 900 })]);
  expect((await prices(b)).get('sealed-item')).toEqual([expect.objectContaining({ variant: '', minor: 4000 })]);
});

test('a deleted entry withdraws the price; switched-off source and stale prices give nothing, never a purchase price', async () => {
  const { a, db, input, prices } = await setup();
  const added = await addEntry(a, { ...input, purchaseMinor: 1234 });
  expect((await prices()).size).toBe(1);
  db.insert(priceFetch).values({ source: 'cardmarket', gameId: 'demo-game', day: '2026-11-30', attemptedAt: 'now', status: 'error' }).run();
  expect(await prices(a, { now: new Date('2026-11-30T12:00Z'), maxAgeDays: 7 })).toEqual(new Map());
  await setSourceEnabled(a, 'cardmarket', false);
  expect(await prices()).toEqual(new Map());
  await setSourceEnabled(a, 'cardmarket', true);
  await deleteEntry(a, 'entry' in added ? added.entry.id : '');
  expect(await prices()).toEqual(new Map());
});

test('hobby: a foreign object and a foreign variant of the same object get no price', async () => {
  const { b, input, prices } = await setup();
  await addEntry(b, { ...input, variant: 'foil' });
  expect(await prices()).toEqual(new Map());
  expect((await prices(b)).get(input.itemId)).toEqual([expect.objectContaining({ variant: 'foil', minor: 900 })]);
});

test('collector: a foreign object and a foreign variant get the current price; other accounts change nothing', async () => {
  const { a, b, input, prices, profile } = await setup();
  await profile('collector');
  await addEntry(b, { ...input, variant: 'foil' });
  await addEntry(b, { itemId: 'sealed-item', quantity: 1, language: 'en', condition: 'sealed' });
  // Konto A besitzt nichts und sieht trotzdem Preise aller Kombinationen; fremder Besitz von B ändert sie nicht.
  expect(await prices()).toEqual(new Map([
    [input.itemId, [
      { variant: 'foil', minor: 900, currency: 'EUR', source: 'cardmarket', attribution: { de: 'Preisdaten: Cardmarket', en: 'Price data: Cardmarket' }, priceDay: '2026-10-22' },
      { variant: 'plain', minor: 500, currency: 'EUR', source: 'cardmarket', attribution: { de: 'Preisdaten: Cardmarket', en: 'Price data: Cardmarket' }, priceDay: '2026-10-22' }]],
    ['sealed-item', [{ variant: '', minor: 4000, currency: 'EUR', source: 'cardmarket', attribution: { de: 'Preisdaten: Cardmarket', en: 'Price data: Cardmarket' }, priceDay: '2026-10-22' }]],
  ]));
  // Konto A fügt plain hinzu; die Antwort wächst nur um die eigene Zeile, nicht um Bs Besitz.
  await addEntry(a, { ...input });
  const before = (await prices()).get(input.itemId);
  await addEntry(b, { ...input });
  expect((await prices()).get(input.itemId)).toEqual(before);
});

test('pro: like collector, foreign combinations get the current price', async () => {
  const { b, input, prices, profile } = await setup();
  await profile('pro');
  await addEntry(b, { ...input, variant: 'foil' });
  const list = (await prices()).get(input.itemId)!;
  expect(list).toHaveLength(2);
  expect(list.map(p => p.variant).sort()).toEqual(['foil', 'plain']);
  expect(list.every(p => p.minor > 0 && p.source === 'cardmarket')).toBe(true);
});

test('a switched-off source hides foreign catalog prices at every profile', async () => {
  const { a, b, input, prices, profile } = await setup();
  await profile('collector');
  await addEntry(b, { ...input, variant: 'foil' });
  expect((await prices()).get(input.itemId)).toHaveLength(2);
  await setSourceEnabled(a, 'cardmarket', false);
  expect(await prices()).toEqual(new Map());
  expect(await prices(b)).toEqual(new Map());
  await setSourceEnabled(a, 'cardmarket', true);
  expect((await prices()).get(input.itemId)).toHaveLength(2);
});
