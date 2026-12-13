import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { fullModule } from '../../../tests/contract/fixtures/ok-full';
import { writeTestPrices } from '../../../tests/helpers/price-file';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import type { UserContext } from '../auth/types';
import { catalogItem, catalogPriceKey } from '../db/schema/catalog';
import { collectionEntry } from '../db/schema/collection';
import { runInTransaction } from '../db/tx';
import { setSourceEnabled } from '../settings';
import { catalogPrices, catalogSortValuesSync } from './value';
import { setPriceProfileSync, type PriceProfile } from './visibility';
const tmp = useTmpDir(); const cleanup = useCleanup(); afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

// Katalog-Sortierung nach Wert (Spec TCG-27 §2): der Sortierwert eines Objekts ist genau der höchste Preis, den die Spalte „Preis“
// (`catalogPrices`) in dieser Währung zeigt; ohne Preis kein Eintrag. Synthetische Objekte und Preise.
async function setup() {
  const c = await collectionDb(tmp(), cleanup);
  const old = fullModule.manifest; cleanup(() => { fullModule.manifest = old; });
  fullModule.manifest = { ...old, sources: { ...old.sources, tcgcsv: { categoryId: 71, subTypes: { Normal: 'plain' } } } };
  await setSourceEnabled(c.a, 'tcgcsv', true);
  const ids = [c.item.id, 'card-2', 'card-3', 'card-4'];
  for (const [n, id] of ids.entries()) if (n) c.db.insert(catalogItem).values({ ...c.item, id, number: String(n + 1), numberKey: String(n + 1), slug: `demo-game/demo-set/sort-${n + 1}` }).run();
  c.db.update(catalogItem).set({ variants: ['plain', 'reverse'] }).where(eq(catalogItem.kind, 'card')).run();
  c.db.delete(catalogPriceKey).run();
  c.db.insert(catalogPriceKey).values([
    { itemId: ids[0], variant: 'plain', source: 'cardmarket', externalId: 'cm-1', field: 'trend' },
    { itemId: ids[0], variant: 'reverse', source: 'cardmarket', externalId: 'cm-1', field: 'trend-holo' },
    { itemId: ids[0], variant: 'plain', source: 'tcgcsv', externalId: 'tc-1', field: 'marketPrice' },
    { itemId: 'card-2', variant: 'plain', source: 'cardmarket', externalId: 'cm-2', field: 'trend' },
    { itemId: 'card-2', variant: 'reverse', source: 'cardmarket', externalId: 'cm-2', field: 'trend-holo' },
    { itemId: 'card-2', variant: 'reverse', source: 'tcgcsv', externalId: 'tc-2r', field: 'marketPrice' },
    { itemId: 'card-3', variant: 'plain', source: 'demo-source', externalId: 'ds-3', field: 'trend' },
    { itemId: 'card-3', variant: 'plain', source: 'tcgcsv', externalId: 'tc-3', field: 'marketPrice' },
    { itemId: 'sealed-item', variant: '', source: 'cardmarket', externalId: 'box', field: 'trend' },
  ]).run();
  // Besitz vor dem Abruf: A Karte 1 normal (Englisch) und Karte 2 Reverse (Deutsch); B Karte 3 normal (Englisch) und Karte 1 normal (Deutsch).
  let n = 0;
  const own = (ctx: UserContext, itemId: string, variant: string, language: string) => c.db.insert(collectionEntry).values({ id: `e-${n++}`, userId: ctx.userId, itemId, quantity: 1, language, variant, condition: 'NM', createdAt: 'now', updatedAt: 'now' }).run();
  own(c.a, ids[0], 'plain', 'en'); own(c.a, 'card-2', 'reverse', 'de'); own(c.b, 'card-3', 'plain', 'en'); own(c.b, ids[0], 'plain', 'de');
  writeTestPrices(c.db, 'demo-game', [
    { source: 'cardmarket', externalId: 'cm-1', field: 'trend', minor: 500 }, { source: 'cardmarket', externalId: 'cm-1', field: 'trend-holo', minor: 900 },
    { source: 'cardmarket', externalId: 'cm-2', field: 'trend', minor: 300 }, { source: 'cardmarket', externalId: 'cm-2', field: 'trend-holo', minor: 1200 },
    { source: 'cardmarket', externalId: 'box', field: 'trend', minor: 4000 }, { source: 'demo-source', externalId: 'ds-3', field: 'trend', minor: 800 },
    { source: 'tcgcsv', externalId: 'tc-1', field: 'marketPrice', minor: 1500, currency: 'USD' }, { source: 'tcgcsv', externalId: 'tc-2r', field: 'marketPrice', minor: 100, currency: 'USD' },
    { source: 'tcgcsv', externalId: 'tc-3', field: 'marketPrice', minor: 2000, currency: 'USD' },
  ]);
  return { ...c, all: [...ids, 'sealed-item'] };
}
const shownMax = async (ctx: UserContext, ids: string[], currency: string) => {
  const out = new Map<string, number>();
  for (const [id, list] of await catalogPrices(ctx, ids, { currencies: [currency] })) {
    const minors = list.filter(p => p.currency === currency).map(p => p.minor); if (minors.length) out.set(id, Math.max(...minors));
  }
  return out;
};

test('the sort value equals the highest shown price in that currency: variants, two sources, a source off, language rule, own and foreign, every profile', async () => {
  const c = await setup();
  for (const profile of ['hobby', 'collector', 'pro'] as PriceProfile[]) for (const off of [null, 'cardmarket', 'demo-source']) {
    setPriceProfileSync(c.db, profile);
    for (const source of ['cardmarket', 'demo-source']) await setSourceEnabled(c.a, source, source !== off);
    for (const ctx of [c.a, c.b]) for (const currency of ['EUR', 'USD']) {
      expect(catalogSortValuesSync(ctx, c.all, currency), `${profile} ${off} ${ctx.userId} ${currency}`).toEqual(await shownMax(ctx, c.all, currency));
    }
  }
  // Nicht leer verglichen: einige Fälle beim Namen.
  for (const source of ['cardmarket', 'demo-source']) await setSourceEnabled(c.a, source, true);
  setPriceProfileSync(c.db, 'hobby');
  expect(catalogSortValuesSync(c.a, c.all, 'EUR')).toEqual(new Map([[c.all[0], 500], ['card-2', 1200]]));
  // Sprachregel: USD nur über einen eigenen englischen Posten; Bs englischer Posten derselben Karte hilft A nicht.
  expect(catalogSortValuesSync(c.a, c.all, 'USD')).toEqual(new Map([[c.all[0], 1500]]));
  expect(catalogSortValuesSync(c.b, c.all, 'USD')).toEqual(new Map([['card-3', 2000]]));
  setPriceProfileSync(c.db, 'collector');
  expect(catalogSortValuesSync(c.a, c.all, 'EUR')).toEqual(new Map([[c.all[0], 900], ['card-2', 1200], ['card-3', 800], ['sealed-item', 4000]]));
  expect(catalogSortValuesSync(c.a, [], 'EUR')).toEqual(new Map());
});

test('more than 500 objects: every own object at hobby and every foreign one at collector gets its value, none is cut off', async () => {
  const c = await collectionDb(tmp(), cleanup);
  c.db.delete(catalogPriceKey).run();
  const ids = Array.from({ length: 620 }, (_, i) => `many-${String(i).padStart(4, '0')}`);
  runInTransaction(c.db, tx => {
    for (const [i, id] of ids.entries()) {
      tx.insert(catalogItem).values({ ...c.item, id, number: String(1000 + i), numberKey: String(1000 + i), slug: `demo-game/demo-set/many-${i}`, variants: ['plain'] }).run();
      tx.insert(catalogPriceKey).values({ itemId: id, variant: 'plain', source: 'cardmarket', externalId: id, field: 'trend' }).run();
      tx.insert(collectionEntry).values({ id: `e-${id}`, userId: 'a', itemId: id, quantity: 1, language: 'en', variant: 'plain', condition: 'NM', createdAt: 'now', updatedAt: 'now' }).run();
    }
  });
  writeTestPrices(c.db, 'demo-game', ids.map((externalId, i) => ({ source: 'cardmarket', externalId, field: 'trend', minor: i + 1 })));
  const expected = new Map(ids.map((id, i) => [id, i + 1]));
  expect(catalogSortValuesSync(c.a, ids, 'EUR')).toEqual(expected);
  // Sammler: B besitzt nichts und bekommt trotzdem den aktuellen Wert aller 620 Objekte.
  setPriceProfileSync(c.db, 'collector');
  expect(catalogSortValuesSync(c.b, ids, 'EUR')).toEqual(expected);
});
