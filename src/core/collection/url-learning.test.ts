import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { collectionDb } from '../../../tests/helpers/collection';
import * as runtime from '../runtime';
import { loadConfig } from '../config';
import { confirm } from './confirm';
import { setConfirmationSettings } from '../settings';
import { learnFromProductUrl, urlLearningSource } from './url-learning';
import { catalogGame, catalogItem, catalogSourceKey } from '../db/schema/catalog';
import { accountRate, catalogLink, collectionEntry, ownProduct } from '../db/schema/collection';
import * as sources from '../modules/sources';
import * as games from '../modules/games';
import { demoSources } from '../../../tests/helpers/demo-sources';
import { moduleFixture } from '../../../tests/helpers/catalog';
import { cardmarket } from '../../../modules/sources/cardmarket';
import { productListUrl } from '../../../modules/sources/cardmarket/product-list';
const tmp = useTmpDir(); const cleanup = useCleanup(); afterEach(() => vi.restoreAllMocks());
async function setup() {
  const dir = tmp(); const c = await collectionDb(dir, cleanup);
  vi.spyOn(runtime, 'getRuntime').mockReturnValue({ db: c.db, config: loadConfig({ DATA_DIR: dir }) } as ReturnType<typeof runtime.getRuntime>);
  c.db.insert(catalogGame).values({ id: 'pokemon', kind: 'full', enabled: true, updatedAt: 'now' }).run();
  c.db.insert(catalogItem).values({ ...c.item, id: 'known-sealed', gameId: 'pokemon', kind: 'sealed', setId: null, number: null, numberKey: null, variants: null, nameEn: 'Synthetic Box', category: 'box_collection' }).run();
  c.db.insert(catalogSourceKey).values({ itemId: 'known-sealed', source: 'cardmarket', externalId: '123' }).run();
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => { throw Error('URL learning must never fetch'); });
  const cache = async (products: unknown[]) => {
    const folder = join(dir, 'cache/sources/cardmarket'); await mkdir(folder, { recursive: true });
    await writeFile(join(folder, createHash('sha256').update(productListUrl(6)).digest('hex') + '.json'), JSON.stringify({ etag: null, modified: null, data: { products } }));
  };
  return { ...c, cache, fetchSpy };
}
const url = 'https://www.cardmarket.com/en/Pokemon/Products/Box-Sets/Synthetic-Box?language=1#fragment';
const product = { idProduct: 123, name: 'Synthetic Box', categoryName: 'Pokémon Box Set' };
test('unique cached product resolves catalog and learns path without query or fragment, never fetching', async () => {
  const { db, a, cache, fetchSpy } = await setup(); await cache([product]);
  expect(await learnFromProductUrl(a, url)).toEqual({ result: 'catalog', itemId: 'known-sealed' });
  expect(db.select().from(catalogLink).get()).toMatchObject({ itemId: 'known-sealed', source: 'cardmarket', path: '/en/Pokemon/Products/Box-Sets/Synthetic-Box' }); expect(fetchSpy).not.toHaveBeenCalled();
});
test('unique product absent in catalog grants evidence only internally; public creation cannot forge it', async () => {
  const { db, a, cache } = await setup(); await cache([{ ...product, idProduct: 456 }]);
  const result = await learnFromProductUrl(a, url); expect(result).toMatchObject({ result: 'own', evidence: 'unique' });
  expect(db.select().from(ownProduct).get()).toMatchObject({ userId: a.userId, kind: 'sealed', category: 'box_collection', sourceRef: { source: 'cardmarket', evidence: 'unique', externalId: '456', url } });
});
test('ambiguous names remain ambiguous even if one external ID already exists in catalog', async () => {
  const { db, a, cache } = await setup(); await cache([product, { ...product, idProduct: 456, idExpansion: 999 }]);
  expect(await learnFromProductUrl(a, url)).toMatchObject({ result: 'own', evidence: 'ambiguous' });
  expect(db.select().from(ownProduct).get()?.sourceRef).toEqual({ source: 'cardmarket', evidence: 'ambiguous', url }); expect(db.select().from(catalogLink).all()).toEqual([]);
});
test('missing list can match unique catalog names but does not manufacture external evidence; unknown is own/none', async () => {
  const { db, a, fetchSpy } = await setup();
  expect(await learnFromProductUrl(a, url)).toMatchObject({ result: 'catalog', itemId: 'known-sealed', hint: 'list-unavailable' });
  const missing = url.replace('Synthetic-Box', 'Unknown-Box');
  expect(await learnFromProductUrl(a, missing)).toMatchObject({ result: 'own', evidence: 'none', hint: 'list-unavailable' });
  expect(db.select().from(ownProduct).get()?.sourceRef).toEqual({ source: 'cardmarket', evidence: 'none', url: missing }); expect(fetchSpy).not.toHaveBeenCalled();
});
test('wrong category and card URLs give own/none, not a sealed key; unknown host is invalid', async () => {
  const { db, a, cache } = await setup(); await cache([product]);
  expect(await learnFromProductUrl(a, url.replace('/Box-Sets/', '/Boosters/'))).toMatchObject({ result: 'own', evidence: 'none' });
  expect(await learnFromProductUrl(a, 'https://www.cardmarket.com/en/Pokemon/Products/Singles/Base-Set/Synthetic-Box')).toMatchObject({ result: 'own', evidence: 'none' });
  expect(db.select().from(ownProduct).all().every(p => p.sourceRef?.externalId === undefined)).toBe(true);
  await expect(learnFromProductUrl(a, url.replace('www.cardmarket.com', 'evil.test'))).rejects.toMatchObject({ body: { code: 'INVALID_URL' } });
});
test('fake source URL, cached list, slug and catalog link run end to end without fetch', async () => {
  const { db, a, fetchSpy } = await setup();
  vi.spyOn(sources, 'sourceModules').mockReturnValue([{ ...demoSources[0], parseProductUrl: () => ({ gameKey: 'Demo', categoryKey: 'Boxes', productSlug: 'synthetic' }), slugify: name => name.toLowerCase(), cachedProductList: async () => [{ externalId: 'fake-id', name: 'Synthetic', category: 'Box' }] }]);
  vi.spyOn(games, 'gameModules').mockReturnValue([{ ...moduleFixture, manifest: { ...moduleFixture.manifest, sources: { 'demo-source': { urlGame: 'Demo', urlCategories: { Boxes: 'box_collection' } } }, sealedCategories: { source: 'demo-source', map: { Box: 'box_collection' } } } }]);
  db.update(catalogItem).set({ nameEn: 'Synthetic' }).where(eq(catalogItem.id, 'sealed-item')).run(); db.insert(catalogSourceKey).values({ itemId: 'sealed-item', source: 'demo-source', externalId: 'fake-id' }).run();
  expect(await learnFromProductUrl(a, 'https://example.test/product/synthetic')).toEqual({ result: 'catalog', itemId: 'sealed-item' });
  expect(db.select().from(catalogLink).get()).toMatchObject({ source: 'demo-source', path: '/product/synthetic' }); expect(fetchSpy).not.toHaveBeenCalled();
});
test('Cardmarket cached list returns unavailable without cache', async () => {
  const ctx = { signal: new AbortController().signal, readCachedJson: async () => null };
  expect(await cardmarket.cachedProductList!(ctx, { idGame: 6 })).toBeNull();
});

test('verified URL evidence survives confirmation and grants the matching sealed price key', async () => {
  const { db, a, b, cache, fetchSpy } = await setup(); await cache([{ ...product, idProduct: 456 }]);
  await setConfirmationSettings(a, { confirmMinAgeDays: 0, confirmMinEntries: 0 });
  // b prüft nur in Spielen mit eigenen Posten (Entscheid Oliver 23.10.2026).
  db.insert(collectionEntry).values({ id: 'entry-of-b', userId: b.userId, itemId: 'known-sealed', quantity: 1, language: 'en', condition: 'sealed', createdAt: 'now', updatedAt: 'now' }).run();
  const result = await learnFromProductUrl(a, url); if (result.result !== 'own') throw Error('expected own product');
  expect(await confirm(b, { kind: 'own_product', id: result.ownProductId })).toEqual({ outcome: 'recorded' });
  expect(await confirm(a, { kind: 'own_product', id: result.ownProductId })).toEqual({ outcome: 'promoted' });
  const key = db.select().from(catalogSourceKey).where(eq(catalogSourceKey.externalId, '456')).get()!;
  expect(key).toMatchObject({ source: 'cardmarket' }); expect(key.itemId).toMatch(/^l_/); expect(fetchSpy).not.toHaveBeenCalled();
});
test('a corrupt cache is unavailable and never triggers a network fallback', async () => {
  const { db, a, cache, fetchSpy } = await setup(); await cache([]);
  const config = runtime.getRuntime().config;
  await writeFile(join(config.dataDir, 'cache/sources/cardmarket', createHash('sha256').update(productListUrl(6)).digest('hex') + '.json'), '{broken');
  expect(await learnFromProductUrl(a, url.replace('Synthetic-Box', 'Unknown-Box'))).toMatchObject({ result: 'own', evidence: 'none', hint: 'list-unavailable' });
  expect(db.select().from(ownProduct).get()?.sourceRef?.externalId).toBeUndefined(); expect(fetchSpy).not.toHaveBeenCalled();
});
test('the source that learns from links is named by its module, per game; games without link learning have none', () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  expect(urlLearningSource('pokemon')).toEqual({ id: 'cardmarket', name: 'Cardmarket' });
  expect(urlLearningSource('demo-game')).toEqual({ id: 'cardmarket', name: 'Cardmarket' });
  expect(urlLearningSource('unknown-game')).toBeNull();
  for (const source of sources.sourceModules()) if (source.parseProductUrl) expect(source.name, source.id).toMatch(/\S/);
});
// #101: Bei ausgeschöpfter Stundengrenze liest der Weg die zwischengespeicherte Liste gar nicht erst.
test('after the hourly product limit the cached list is not read', async () => {
  const { db, a } = await setup();
  const list = vi.fn(async () => [{ externalId: 'fake-id', name: 'Synthetic', category: 'Box' }]);
  vi.spyOn(sources, 'sourceModules').mockReturnValue([{ ...demoSources[0], parseProductUrl: () => ({ gameKey: 'Demo', categoryKey: 'Boxes', productSlug: 'synthetic' }), slugify: name => name.toLowerCase(), cachedProductList: list }]);
  vi.spyOn(games, 'gameModules').mockReturnValue([{ ...moduleFixture, manifest: { ...moduleFixture.manifest, sources: { 'demo-source': { urlGame: 'Demo', urlCategories: { Boxes: 'box_collection' } } }, sealedCategories: { source: 'demo-source', map: { Box: 'box_collection' } } } }]);
  db.insert(accountRate).values({ userId: a.userId, kind: 'product', window: new Date().toISOString().slice(0, 13), count: 20 }).run();
  await expect(learnFromProductUrl(a, 'https://example.test/product/synthetic')).rejects.toMatchObject({ body: { code: 'RATE_LIMITED' } });
  expect(list).not.toHaveBeenCalled();
});
