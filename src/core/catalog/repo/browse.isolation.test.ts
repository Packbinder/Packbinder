import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { browseDb } from '../../../../tests/helpers/catalog-browse';
import { collectionDb } from '../../../../tests/helpers/collection';
import { expectIsolation } from '../../../../tests/helpers/isolation';
import { useCleanup, useTmpDir } from '../../../../tests/helpers/tmp';
import { fullModule } from '../../../../tests/contract/fixtures/ok-full';
import { writeTestPrices } from '../../../../tests/helpers/price-file';
import { catalogPriceKey } from '../../db/schema/catalog';
import { wishlistItem, collectionEntry } from '../../db/schema/collection';
import { setAccountCurrenciesSync } from '../../pricing/currency';
import { catalogSortValuesSync } from '../../pricing/value';
import { setPriceProfileSync } from '../../pricing/visibility';
import { setSourceEnabled } from '../../settings';
import { catalogCalendar, catalogCardRarities, catalogCards, catalogCardSets, catalogGameCards, catalogGames, catalogProductCategories, catalogProductSets, catalogProducts, catalogSetStats, catalogSets, missingCards, resolveCatalogSet, setProgress } from './browse';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());

test('catalog pages count only the caller’s own pieces; another account’s collection changes nothing', async () => {
  const d = await browseDb(tmp(), cleanup);
  const box = d.products[0].id;
  // Ab Sammler rechnet der Fortschritt auch Kosten bis vollständig; auch sie hängen nur vom eigenen Bestand ab.
  setPriceProfileSync(d.db, 'collector');
  // Wert-Sortierung (Spec TCG-27): Preise für die Karten 1 bis 6 und das Produkt; fremder Besitz verschiebt weder Werte noch Reihenfolge.
  const priced = [1, 2, 3, 4, 5, 6].map(n => d.byNumber(n).id);
  d.db.insert(catalogPriceKey).values([...priced.map(itemId => ({ itemId, variant: 'plain', source: 'cardmarket', externalId: itemId, field: 'trend' })),
    { itemId: box, variant: '', source: 'cardmarket', externalId: box, field: 'trend' }]).run();
  writeTestPrices(d.db, 'demo-game', [...priced, box].map((externalId, i) => ({ source: 'cardmarket', externalId, field: 'trend', minor: 700 - i * 100 })));
  await expectIsolation({ users: [d.a, d.b],
    seed: async ctx => {
      // A besitzt Karte 1, B Karten 2 bis 5 und ein Produkt: B's Besitz darf weder Zahlen noch Filter von A verschieben.
      const numbers = ctx.userId === 'a' ? [1] : [2, 3, 4, 5];
      for (const n of numbers) d.own(ctx.userId, d.byNumber(n).id, 2);
      if (ctx.userId === 'b') d.own('b', box, 4, null);
      return d.db.select({ id: collectionEntry.id }).from(collectionEntry).where(eq(collectionEntry.userId, ctx.userId)).all().map(r => r.id);
    },
    rowsOf: async userId => d.db.select().from(collectionEntry).where(eq(collectionEntry.userId, userId)).all(),
    read: {
      catalogGames: async ctx => catalogGames(ctx),
      catalogSets: async ctx => catalogSets(ctx, { gameId: 'demo-game' }),
      resolveCatalogSet: async (ctx, id) => resolveCatalogSet(ctx, 'demo-game', id),
      catalogCards: async ctx => catalogCards(ctx, { gameId: 'demo-game', setId: d.set.id }),
      catalogGameCards: async ctx => catalogGameCards(ctx, { gameId: 'demo-game' }),
      gameCardsOwned: async ctx => catalogGameCards(ctx, { gameId: 'demo-game', filter: 'owned' }),
      gameCardsMissing: async ctx => catalogGameCards(ctx, { gameId: 'demo-game', filter: 'missing', setId: d.set.id }),
      catalogCardSets: async ctx => catalogCardSets(ctx, 'demo-game'),
      catalogCardRarities: async ctx => catalogCardRarities(ctx, 'demo-game'),
      catalogProductSets: async ctx => catalogProductSets(ctx, 'demo-game'),
      catalogCalendar: async ctx => catalogCalendar(ctx, { today: '2026-11-02' }),
      missingCards: async ctx => missingCards(ctx, { gameId: 'demo-game', setId: d.set.id, master: true }),
      missing: async ctx => catalogCards(ctx, { gameId: 'demo-game', setId: d.set.id, filter: 'missing' }),
      owned: async ctx => catalogCards(ctx, { gameId: 'demo-game', setId: d.set.id, filter: 'owned' }),
      missingMaster: async ctx => catalogCards(ctx, { gameId: 'demo-game', setId: d.set.id, filter: 'missing', master: true }),
      setProgress: async ctx => [...await setProgress(ctx, { gameId: 'demo-game', setIds: [d.set.id, d.newer.id] })],
      catalogProducts: async ctx => catalogProducts(ctx, { gameId: 'demo-game', filter: 'owned' }),
      cardsByValue: async ctx => catalogCards(ctx, { gameId: 'demo-game', setId: d.set.id, sort: 'value', dir: 'asc' }),
      gameCardsByValue: async ctx => catalogGameCards(ctx, { gameId: 'demo-game', sort: 'value' }),
      productsByValue: async ctx => catalogProducts(ctx, { gameId: 'demo-game', sort: 'value' }),
      sortValues: async ctx => [...catalogSortValuesSync(ctx, [...priced, box], 'EUR')],
      setStats: async ctx => catalogSetStats(ctx, 'demo-game', d.set.id),
      productCategories: async ctx => catalogProductCategories(ctx, 'demo-game'),
    },
  });
});

// Gegenlesen #80: Das Herz ist ein Wahrheitswert, keine fremde ID. Der fremde Wunsch liegt nur bei B, auf sichtbaren Objekten.
test('the wish toggle never reads the wishes of another account', async () => {
  const d = await collectionDb(tmp(), cleanup);
  const wish = (userId: string, itemId: string) => d.db.insert(wishlistItem).values({ id: `w-${userId}-${itemId}`, userId, itemId, createdAt: '2026-11-01T00:00:00.000Z' }).run();
  wish(d.b.userId, d.item.id); wish(d.b.userId, 'sealed-item');
  const wished = () => [catalogCards(d.a, { gameId: 'demo-game', setId: d.set.id }).rows.map(r => r.wished), catalogProducts(d.a, { gameId: 'demo-game' }).rows.map(r => r.wished)];
  expect(wished()).toEqual([[false], [false]]);
  wish(d.a.userId, d.item.id); wish(d.a.userId, 'sealed-item');
  expect(wished()).toEqual([[true], [true]]);
});

// Sprachregel (Spec Preise §7.3) in der Wert-Sortierung: USD gilt bei Hobby nur über einen eigenen englischen Posten. Bs englischer
// Posten derselben Karte gibt A keinen USD-Wert und verschiebt seine Reihenfolge nicht; B selbst sieht seinen.
test('value sort never uses the language-rule price of another account', async () => {
  const d = await browseDb(tmp(), cleanup);
  const old = fullModule.manifest; cleanup(() => { fullModule.manifest = old; });
  fullModule.manifest = { ...old, sources: { ...old.sources, tcgcsv: { categoryId: 71, subTypes: { Normal: 'plain' } } } };
  await setSourceEnabled(d.a, 'tcgcsv', true);
  const [one, two] = [d.byNumber(1).id, d.byNumber(2).id];
  d.db.insert(catalogPriceKey).values([one, two].map(itemId => ({ itemId, variant: 'plain', source: 'tcgcsv', externalId: `tc-${itemId}`, field: 'marketPrice' }))).run();
  for (const ctx of [d.a, d.b]) setAccountCurrenciesSync(ctx, ['USD', 'EUR']);
  const prices = () => writeTestPrices(d.db, 'demo-game', [{ source: 'tcgcsv', externalId: `tc-${one}`, field: 'marketPrice', minor: 100, currency: 'USD' },
    { source: 'tcgcsv', externalId: `tc-${two}`, field: 'marketPrice', minor: 900, currency: 'USD' }]);
  await expectIsolation({ users: [d.a, d.b],
    // A besitzt beide Karten auf Deutsch, B Karte 2 auf Englisch; je danach ein Abruf, der Besitz gilt also.
    seed: async ctx => {
      if (ctx.userId === 'a') { d.own('a', one, 1, 'plain', 'de'); d.own('a', two, 1, 'plain', 'de'); } else d.own('b', two, 1, 'plain', 'en');
      prices();
      return d.db.select({ id: collectionEntry.id }).from(collectionEntry).where(eq(collectionEntry.userId, ctx.userId)).all().map(r => r.id);
    },
    rowsOf: async userId => d.db.select().from(collectionEntry).where(eq(collectionEntry.userId, userId)).all(),
    read: {
      sortValues: async ctx => [...catalogSortValuesSync(ctx, [one, two], 'USD')],
      cardsByValue: async ctx => catalogCards(ctx, { gameId: 'demo-game', setId: d.set.id, sort: 'value' }).rows.slice(0, 2).map(r => r.id),
    },
  });
  expect(catalogSortValuesSync(d.a, [one, two], 'USD')).toEqual(new Map());
  expect(catalogSortValuesSync(d.b, [one, two], 'USD')).toEqual(new Map([[two, 900]]));
  expect(catalogCards(d.b, { gameId: 'demo-game', setId: d.set.id, sort: 'value' }).rows[0].id).toBe(two);
});
