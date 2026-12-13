import { and, eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { collectionDb, ownedEarly } from '../../../tests/helpers/collection';
import { moduleFixture } from '../../../tests/helpers/catalog';
import * as runtime from '../runtime';
import { loadConfig } from '../config';
import * as modules from '../modules/games';
import { gameManifestSchema } from '../modules/game-manifest';
import { addEntry, createFolder } from '../collection/commands';
import { createOwnProduct } from '../collection/products';
import { openPriceFileWrite, pricesDirFor } from '../db/prices/file';
import { beginImport } from './store/import';
import { markGlobalMigrated } from './store/markers';
import { withReferences } from './references';
import { collectionValue } from './value';
import { syncPrices } from './import';
import { cardmarket } from '../../../modules/sources/cardmarket';
import { priceFetch, pricePoint } from '../db/schema/pricing';
import { catalogGame, catalogItem, catalogPriceKey } from '../db/schema/catalog';
import { setPriceSourceOrder, setSourceEnabled } from '../settings';
const tmp = useTmpDir(); const cleanup = useCleanup(); afterEach(() => vi.restoreAllMocks());
async function setup() {
  const c = await collectionDb(tmp(), cleanup);
  vi.spyOn(modules, 'gameModules').mockReturnValue([{ ...moduleFixture, manifest: { ...moduleFixture.manifest,
    variants: [...moduleFixture.manifest.variants, { id: 'foil', names: { de: 'Foil', en: 'Foil' } }],
    priceKeys: { plain: [{ source: 'cardmarket', field: 'trend' }, { source: 'demo-source', field: 'trend' }], foil: [{ source: 'cardmarket', field: 'trend-foil' }] } } }]);
  c.db.update(catalogItem).set({ variants: ['plain', 'foil'] }).where(eq(catalogItem.id, c.item.id)).run();
  c.db.delete(catalogPriceKey).run();
  c.db.insert(catalogPriceKey).values([
    { itemId: c.item.id, variant: 'plain', source: 'cardmarket', externalId: 'used', field: 'trend' },
    { itemId: c.item.id, variant: 'foil', source: 'cardmarket', externalId: 'used', field: 'trend-foil' },
    { itemId: c.item.id, variant: 'plain', source: 'demo-source', externalId: 'other', field: 'trend' },
  ]).run();
  for (const source of ['cardmarket', 'demo-source']) c.db.insert(priceFetch).values({ source, gameId: 'demo-game', day: '2026-10-22', attemptedAt: 'now', status: 'ok' }).run();
  c.db.insert(pricePoint).values([
    { source: 'cardmarket', externalId: 'used', field: 'trend', currency: 'EUR', day: '2026-10-22', valueMinor: 500 },
    { source: 'demo-source', externalId: 'other', field: 'trend', currency: 'EUR', day: '2026-10-22', valueMinor: 700 },
  ]).run();
  return { ...c, value: () => collectionValue(c.a, {}, { now: new Date('2026-10-22T12:00Z') }) };
}
test('foil never uses normal; purchase fallback marked; absent and zero purchase never become value', async () => {
  const { a, input, value } = await setup();
  await addEntry(a, { ...input, variant: 'foil', quantity: 2, purchaseMinor: 300 });
  await addEntry(a, { ...input, variant: 'foil', quantity: 3, purchaseMinor: 0 });
  await addEntry(a, { ...input, variant: 'foil', quantity: 4 });
  const result = await value();
  expect(result.total).toMatchObject({ market: {}, purchaseFallback: { minor: 600, pieces: 2 }, withoutValue: { pieces: 7 }, cost: { minor: 600, pieces: 5, unknownPieces: 4 }, difference: { minor: 0, comparablePieces: 2 } });
  expect(result.entries.map(e => [e.basis, e.minor, e.source])).toEqual([['purchase', 600, null], ['none', null, null], ['none', null, null]]);
});
// Spec §12 Punkt 9: auch ohne eigenen Preis-Schlüssel der Variante nie der Normalpreis; ein Manifest ohne Preisfeld je Variante ist ungültig.
test('foil without its own price key never takes the normal price; a manifest without a price field per variant is invalid', async () => {
  const { db, a, input, value } = await setup();
  db.delete(catalogPriceKey).where(eq(catalogPriceKey.variant, 'foil')).run();
  await addEntry(a, { ...input, variant: 'foil', quantity: 2, purchaseMinor: 300 }); await addEntry(a, { ...input, variant: 'foil', quantity: 1 });
  const result = await value();
  expect(result.total).toMatchObject({ market: {}, purchaseFallback: { minor: 600, pieces: 2 }, withoutValue: { pieces: 1 } });
  expect(result.entries.map(e => [e.basis, e.minor])).toEqual([['purchase', 600], ['none', null]]);
  expect(gameManifestSchema.safeParse(moduleFixture.manifest).success).toBe(true);
  const withoutReverse = Object.fromEntries(Object.entries(moduleFixture.manifest.priceKeys).filter(([variant]) => variant !== 'reverse'));
  const parsed = gameManifestSchema.safeParse({ ...moduleFixture.manifest, priceKeys: withoutReverse });
  expect(parsed.success).toBe(false); expect(parsed.error?.issues.map(i => i.message)).toContain('price keys required per variant');
});
test('difference only comparable pieces; summaries by game, folder and kind preserve attribution', async () => {
  const { a, input, value } = await setup(); const folder = await createFolder(a, 'Synthetic');
  await addEntry(a, { ...input, quantity: 2, purchaseMinor: 200, folderId: folder.id });
  await addEntry(a, { ...input, quantity: 3 });
  const result = await value();
  expect(result.total).toMatchObject({ market: { cardmarket: { minor: 2500, pieces: 5 } }, cost: { minor: 400, pieces: 2, unknownPieces: 3 }, difference: { minor: 600, comparablePieces: 2 }, priceDay: '2026-10-22' });
  expect(result.byGame['demo-game']).toEqual(result.total); expect(result.byKind.card).toEqual(result.total);
  expect(result.byFolder[folder.id].market.cardmarket).toEqual({ minor: 1000, pieces: 2 });
  expect(result.entries[0]).toMatchObject({ basis: 'market', source: 'cardmarket', attribution: { de: 'Preisdaten: Cardmarket', en: 'Price data: Cardmarket' }, priceDay: '2026-10-22' });
});
test('source switch hides all source values and configured order overrides manifest, including fake source', async () => {
  const { a, input, value } = await setup(); await addEntry(a, { ...input, purchaseMinor: 200 });
  await setPriceSourceOrder(a, ['demo-source', 'cardmarket']);
  expect((await value()).entries[0]).toMatchObject({ source: 'demo-source', minor: 700, attribution: { de: 'Synthetische Quelle', en: 'Synthetic source' } });
  await setSourceEnabled(a, 'demo-source', false); expect((await value()).entries[0]).toMatchObject({ source: 'cardmarket', minor: 500 });
  await setSourceEnabled(a, 'cardmarket', false); expect((await value()).entries[0]).toMatchObject({ basis: 'purchase', minor: 200, hints: ['source-off'] });
});
test('failed fetch hint reaches value; disabled games excluded and retired objects still valued', async () => {
  const { db, a, input, item, value } = await setup(); await addEntry(a, input);
  db.update(catalogItem).set({ status: 'retired' }).where(eq(catalogItem.id, item.id)).run();
  db.update(priceFetch).set({ day: '2026-10-21' }).run(); db.update(pricePoint).set({ day: '2026-10-21' }).run();
  db.insert(priceFetch).values({ source: 'cardmarket', gameId: 'demo-game', day: '2026-10-22', attemptedAt: 'now', status: 'error' }).run();
  expect((await value()).total).toMatchObject({ market: { cardmarket: { minor: 500, pieces: 1 } }, hints: ['fetch-failed'] });
  db.update(catalogGame).set({ enabled: false }).where(eq(catalogGame.id, 'demo-game')).run(); expect((await value()).entries).toEqual([]);
});
test('own products have purchase fallback only, never market; market with zero cost is comparable', async () => {
  const { a, input, value } = await setup();
  const own = await createOwnProduct(a, { gameId: 'demo-game', kind: 'sealed', name: 'Synthetic', category: 'booster', languages: ['en'] });
  await addEntry(a, { ownProductId: own.ownProduct.id, quantity: 2, purchaseMinor: 123, language: 'en', condition: 'sealed' });
  await addEntry(a, { ...input, purchaseMinor: 0 });
  expect((await value()).total).toMatchObject({ purchaseFallback: { minor: 246, pieces: 2 }, difference: { minor: 500, comparablePieces: 3 }, cost: { minor: 246, pieces: 3, unknownPieces: 0 } });
});
test('latest successful empty field forces fallback even with older positive points', async () => {
  const { db, a, input, value } = await setup(); await addEntry(a, { ...input, variant: 'foil', purchaseMinor: 200 });
  db.insert(pricePoint).values({ source: 'cardmarket', externalId: 'used', field: 'trend-foil', currency: 'EUR', day: '2026-10-21', valueMinor: 999 }).run();
  expect((await value()).entries[0]).toMatchObject({ basis: 'purchase', minor: 200 });
  db.delete(priceFetch).where(and(eq(priceFetch.source, 'demo-source'), eq(priceFetch.day, '2026-10-22'))).run();
});

test('a held outlier sums the admitted value; held true with rawMinor, held pieces counted', async () => {
  const { db, a, input, value } = await setup();
  await addEntry(a, { ...input, quantity: 2 });
  await addEntry(a, { ...input, quantity: 1, variant: 'foil' }); ownedEarly(db);
  markGlobalMigrated(db, new Date('2026-10-22T12:00Z'));
  const references = new Map([['trend', { base: 'avg30', confirm: 'avg7' }]]);
  const file = openPriceFileWrite(pricesDirFor(db), 'demo-game'); cleanup(() => file.close());
  const run = (day: string, fields: Record<string, number>) => {
    const job = beginImport(file, { source: 'cardmarket', scope: withReferences([{ externalId: 'used', field: 'trend' }, { externalId: 'used', field: 'trend-foil' }], references), outliers: { references, threshold: 0.5 } });
    job.add('used', fields);
    job.commit({ day, now: new Date(`${day}T06:41:00Z`), dataCreatedAt: null });
  };
  run('2026-10-21', { trend: 1, avg30: 1, avg7: 1, 'trend-foil': 7 });
  const first = (await value()).entries[0];
  expect(first).toMatchObject({ basis: 'market', minor: 200, held: false });
  expect(first.rawMinor).toBeUndefined();
  run('2026-10-22', { trend: 10, avg30: 1, avg7: 1.1, 'trend-foil': 7 });
  const result = await value();
  // Gehalten: gezählt wird avg7 desselben Tages (1,10 € je Stück, Spec §5 ohne Gedächtnis).
  expect(result.entries.map(e => [e.held, e.rawMinor, e.countedMinor, e.minor])).toEqual([[true, 1000, 110, 220], [false, undefined, undefined, 700]]);
  expect(result.total.market.cardmarket).toEqual({ minor: 920, pieces: 3 });
  expect(result.total.heldPieces).toBe(2);
  expect(result.byGame['demo-game'].heldPieces).toBe(2);
});

test('configured runtime timezone and max age apply when process environment differs', async () => {
  const { db, a, input } = await setup(); await addEntry(a, input);
  vi.spyOn(runtime, 'getRuntime').mockReturnValue({ db, config: loadConfig({ TZ: 'Europe/Berlin', PRICE_MAX_AGE_DAYS: '0' }) } as ReturnType<typeof runtime.getRuntime>);
  const result = await collectionValue(a, {}, { now: new Date('2026-10-21T23:30:00Z') });
  expect(result.entries[0]).toMatchObject({ basis: 'market', minor: 500, priceDay: '2026-10-22' });
});

test('same-day failed retry preserves successful price and records the latest attempt separately', async () => {
  const { db, a, input, value } = await setup(); await addEntry(a, input); ownedEarly(db);
  db.delete(priceFetch).run(); db.delete(pricePoint).run();
  let amount = 10;
  const source = { ...cardmarket, priceGuideCreatedAt: () => '2026-10-22T04:00:00Z', async *priceGuide() { yield { externalId: 'used', fields: { trend: amount } }; } };
  const run = (now: string) => syncPrices({ db, gameId: 'demo-game', sources: [source], now: new Date(now), signal: new AbortController().signal });
  await run('2026-10-21T04:41:00Z'); amount = 20; await run('2026-10-22T04:41:00Z');
  source.priceGuide = async function* () { yield { externalId: 'used', fields: { trend: 99 } }; throw Error('synthetic interrupted retry'); };
  const failed = await run('2026-10-22T10:00:00Z');
  expect(failed.sources.cardmarket.status).toBe('error');
  expect((await value()).entries[0]).toMatchObject({ minor: 2000, basis: 'market', priceDay: '2026-10-22', hints: ['fetch-failed'] });
  expect(db.select().from(priceFetch).where(and(eq(priceFetch.source, 'cardmarket'), eq(priceFetch.day, '2026-10-22'))).get()).toMatchObject({
    status: 'ok', attemptedAt: '2026-10-22T04:41:00.000Z', error: null, dataCreatedAt: '2026-10-22T04:00:00Z', lastAttemptedAt: '2026-10-22T10:00:00.000Z', lastError: 'synthetic interrupted retry',
  });
  source.priceGuide = async function* () { yield { externalId: 'used', fields: { trend: 30 } }; };
  await run('2026-10-22T11:00:00Z');
  expect((await value()).entries[0]).toMatchObject({ minor: 3000, priceDay: '2026-10-22', hints: [] });
  expect(db.select().from(priceFetch).where(and(eq(priceFetch.source, 'cardmarket'), eq(priceFetch.day, '2026-10-22'))).get()).toMatchObject({ lastAttemptedAt: '2026-10-22T11:00:00.000Z', lastError: null });
});

import {cyberpunk} from '../../../modules/games/cyberpunk/loader';
test('Cyberpunk normal cards fall back to trend-foil when trend has no value',async()=>{
 const {db,a,input,value}=await setup();
 vi.spyOn(modules,'gameModules').mockReturnValue([{...cyberpunk,manifest:{...cyberpunk.manifest,id:'demo-game'}}]);
 db.update(catalogItem).set({variants:['normal']}).where(eq(catalogItem.id,input.itemId!)).run();
 db.delete(catalogPriceKey).run();db.insert(catalogPriceKey).values(['trend','trend-foil'].map(field=>({itemId:input.itemId!,variant:'normal',source:'cardmarket',externalId:'used',field}))).run();
 db.delete(pricePoint).run();db.insert(pricePoint).values([{source:'cardmarket',externalId:'used',field:'trend-foil',currency:'EUR',day:'2026-10-22',valueMinor:6572}]).run();
 await addEntry(a,{...input,variant:'normal',quantity:1});
 expect((await value()).entries[0]).toMatchObject({basis:'market',minor:6572,source:'cardmarket'});
});

test('collection valuation batches keys and reads each source switch once per calculation', async () => {
  const d = await setup();
  for (let n = 0; n < 20; n++) {
    const id = `batch-${n}`;
    d.db.insert(catalogItem).values({ ...d.item, id, slug: id, number: id, numberKey: id }).run();
    d.db.insert(catalogPriceKey).values({ itemId: id, variant: 'plain', source: 'cardmarket', externalId: 'used', field: 'trend' }).run();
    await addEntry(d.a, { ...d.input, itemId: id });
  }
  const sql: string[] = [];
  const prepare = d.db.$client.prepare.bind(d.db.$client);
  vi.spyOn(d.db.$client, 'prepare').mockImplementation((query: string) => { sql.push(query); return prepare(query); });
  await d.value();
  expect(sql.filter(q => /from "catalog_price_key"/i.test(q)).length, 'batched key reads').toBeLessThan(10);
  // Schalter sind Parameter der instance_meta-Abfrage; alle Metadaten zusammen bleiben konstant statt je Posten zu wachsen.
  expect(sql.filter(q => /from "instance_meta"/i.test(q)).length, 'metadata reads').toBeLessThan(15);
});

test('a batched ambiguous key excludes only its source, keeping a matching identifier at another source', async () => {
  const d = await setup();
  d.db.insert(catalogItem).values({ ...d.item, id: 'duplicate', slug: 'duplicate', number: 'duplicate', numberKey: 'duplicate' }).run();
  d.db.insert(catalogPriceKey).values([d.item.id, 'duplicate'].map(itemId => ({ itemId, variant: 'plain', source: 'tcgcsv', externalId: 'used', field: 'trend' }))).run();
  await addEntry(d.a, d.input);
  expect((await d.value()).entries[0]).toMatchObject({ basis: 'market', source: 'cardmarket', minor: 500 });
});
