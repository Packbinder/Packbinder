import { expect, test } from 'vitest';
import { eq } from 'drizzle-orm';
import { pokemon } from './loader';
import { checkContract } from '../../../tests/contract/check-contract';
import type { LoaderContext, SetState } from '../../../src/core/modules/game-module';
import { canonicalHash, type CatalogRecord } from '../../../src/core/catalog/records';
import { applyBatch, createApplyRun } from '../../../src/core/catalog/apply';
import { catalogDb } from '../../../tests/helpers/catalog';
import { catalogGame, catalogItem, catalogSetImport, catalogPriceKey } from '../../../src/core/db/schema/catalog';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import responses from './fixtures/responses.json';
import recording from './fixtures/recording.json';
const tmp = useTmpDir(); const cleanup = useCleanup();
const data = responses as Record<string, unknown>;
export function pokemonContext(opts: { state?: SetState; refresh?: boolean; failCard?: number; stem?: boolean; rarity?: string; image?: (card: Record<string, unknown>) => unknown } = {}): { ctx: LoaderContext; calls: string[] } {
  let cardCalls = 0; const calls: string[] = [];
  return { calls, ctx: {
    signal: new AbortController().signal, log() {}, known: { setState: async () => opts.state ?? null, setsToRefresh: async () => opts.refresh ? [{ source: 'tcgdex', externalId: 'base1' }] : [] },
    async fetchJson(_source, url) {
      calls.push(url);
      if (url.includes('/cards/')) { cardCalls++; if (opts.failCard === cardCalls) throw new Error('tcgdex failure'); }
      if (!(url in data)) throw new Error(`Unexpected fetch: ${url}`);
      const value = structuredClone(data[url]);
      if (url.includes('/cards/') && value && typeof value === 'object') {
        const card = value as Record<string, unknown>; if (opts.rarity) card.rarity = opts.rarity;
        if (opts.image) card.image = opts.image(card);
        // Explicitly synthetic stem-form case; live responses are retained verbatim after whitelisting.
        if (opts.stem) { card.thirdParty = { cardmarket: 273696 }; delete card.variants_detailed; }
      }
      return value;
    },
  } };
}
async function records(ctx: LoaderContext) { const rows: CatalogRecord[] = []; for await (const row of pokemon.load(ctx)) rows.push(row); return rows; }
test('Pokémon contract, German names, English-only sets, Pocket exclusion and category whitelist', async () => {
  expect(await checkContract(pokemon, pokemonContext().ctx)).toEqual([]);
  const { ctx, calls } = pokemonContext(); const rows = await records(ctx);
  const sets = rows.filter(r => r.type === 'set'); expect(sets).toHaveLength(2);
  expect(sets.find(s => s.code === 'base1')).toMatchObject({ nameEn: 'Base Set', nameDe: 'Grundset' });
  expect(sets.find(s => s.code === recording.sets[1])?.nameDe).toBeUndefined();
  expect(calls).not.toContain(`https://api.tcgdex.net/v2/de/sets/${recording.sets[1]}`);
  expect(sets.some(s => s.code === 'A1')).toBe(false);
  const sealed = rows.filter(r => r.type === 'sealed'); expect(sealed.length).toBeGreaterThan(0);
  expect(sealed.every(s => pokemon.manifest.sealedCategories.map[s.category.value])).toBe(true);
  expect(sealed.some(s => s.category.value === 'Pokémon Coins')).toBe(false);
});
test('both Cardmarket-ID forms and first-edition stamp map to their variant; reverse uses manifest key', async () => {
  for (const stem of [false, true]) {
    const cards = (await records(pokemonContext({ stem }).ctx)).filter(r => r.type === 'card');
    expect(cards[0].sourceKeys).toContainEqual({ source: 'cardmarket', externalId: '273696' });
    expect(cards[0].priceKeys.find(k => k.variant === 'holo')?.externalId).toBe('273696');
    expect(cards[0].priceKeys.find(k => k.variant === 'firstEdition')?.externalId).toBe(stem ? '273696' : '660227');
  }
  expect(pokemon.manifest.priceKeys.reverse[0].field).toBe('trend-holo');
});
test('partial set reloads fully, completes only after the last card, and refreshed rarity keeps ID', async () => {
  const db = await catalogDb(tmp(), cleanup);
  db.insert(catalogGame).values({ id: pokemon.manifest.id, kind: 'full', enabled: true, updatedAt: 'now' }).run();
  let run = createApplyRun(pokemon, { now: new Date() });
  await expect(async () => { for await (const row of pokemon.load(pokemonContext({ failCard: 3 }).ctx)) applyBatch(db, run, [row]); }).rejects.toThrow('tcgdex');
  expect(db.select().from(catalogSetImport).get()?.status).toBe('partial');
  const first = db.select().from(catalogItem).get()!;
  run = createApplyRun(pokemon, { now: new Date() });
  for await (const row of pokemon.load(pokemonContext({ state: { status: 'partial', itemCount: 102, detailHash: 'old', detailsAt: null } }).ctx)) applyBatch(db, run, [row]);
  expect(db.select().from(catalogSetImport).all().every(s => s.status === 'complete')).toBe(true);
  run = createApplyRun(pokemon, { now: new Date() });
  const refreshed = pokemonContext({ refresh: true, rarity: 'Corrected' });
  refreshed.ctx.known.setState = async key => {
    const set = data[`https://api.tcgdex.net/v2/en/sets/${key.externalId}`] as { cards: unknown[]; cardCount: { total: number } };
    return { status: 'complete', itemCount: set.cardCount.total, detailHash: canonicalHash(set.cards), detailsAt: '2026-10-18' };
  };
  for await (const row of pokemon.load(refreshed.ctx)) applyBatch(db, run, [row]);
  expect(refreshed.calls.filter(url => url.includes('/cards/'))).toHaveLength(3);
  expect(db.select().from(catalogItem).where(eq(catalogItem.id, first.id)).get()?.rarity).toBe('Corrected');
});
test('unchanged recent sets do not fetch card details; changed cardinality/hash do', async () => {
  const { ctx, calls } = pokemonContext();
  ctx.known.setState = async key => {
    const set = data[`https://api.tcgdex.net/v2/en/sets/${key.externalId}`] as { cards: unknown[]; cardCount: { total: number } };
    return { status: 'complete', itemCount: set.cardCount.total, detailHash: canonicalHash(set.cards), detailsAt: '2026-10-19' };
  };
  await records(ctx); expect(calls.filter(c => c.includes('/cards/'))).toEqual([]);
  const changed = pokemonContext({ state: { status: 'complete', itemCount: 0, detailHash: 'old', detailsAt: '2026-10-19' } });
  await records(changed.ctx); expect(changed.calls.filter(c => c.includes('/cards/'))).toHaveLength(6);
});

test('reverse variant produces trend-holo in the catalog, and sealed expansion resolves through card votes', async () => {
  const { ctx } = pokemonContext(); const fetch = ctx.fetchJson;
  ctx.fetchJson = async (source, url, opts) => {
    const result = await fetch(source, url, opts);
    if (url.endsWith('/cards/base1-1')) return { ...(result as object), variants: { reverse: true }, thirdParty: { cardmarket: 273696 }, variants_detailed: [] };
    if (url.includes('products_nonsingles')) {
      const singles = data['https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_6.json'] as { products: { idProduct: number; idExpansion: number }[] };
      const expansion = singles.products.find(p => p.idProduct === 273696)!.idExpansion;
      return { products: [{ idProduct: 999999991, name: 'Synthetic Sealed', idExpansion: expansion, categoryName: 'Pokémon Booster' }] };
    }
    return result;
  };
  const db = await catalogDb(tmp(), cleanup); db.insert(catalogGame).values({ id: 'pokemon', kind: 'full', enabled: true, updatedAt: 'now' }).run();
  const run = createApplyRun(pokemon, { now: new Date() });
  for await (const row of pokemon.load(ctx)) applyBatch(db, run, [row]);
  const reverse = db.select().from(catalogPriceKey).where(eq(catalogPriceKey.variant, 'reverse')).get();
  expect(reverse).toMatchObject({ field: 'trend-holo', externalId: '273696' });
  expect(db.select().from(catalogItem).where(eq(catalogItem.kind, 'sealed')).get()?.setId).toBe(db.select().from(catalogItem).where(eq(catalogItem.id, reverse!.itemId)).get()?.setId);
});

test('first edition has an object key; duplicate one-key source becomes a candidate and absent source survives',async()=>{
  const db=await catalogDb(tmp(),cleanup); db.insert(catalogGame).values({id:'pokemon',kind:'full',enabled:true,updatedAt:'now'}).run();
  const rows=await records(pokemonContext().ctx); const r=rows.find(r=>r.type==='card')!; if(r.type!=='card') throw Error('fixture');
  expect(r.sourceKeys).toContainEqual({source:'cardmarket',externalId:'660227'});
  applyBatch(db,createApplyRun(pokemon,{now:new Date()}),rows);
  const first=db.select().from(catalogItem).where(eq(catalogItem.numberKey,r.number.toUpperCase())).get()!;
  const {catalogSourceKey,catalogCandidate}=await import('../../../src/core/db/schema/catalog');
  const before=db.select().from(catalogSourceKey).where(eq(catalogSourceKey.itemId,first.id)).all();
  applyBatch(db,createApplyRun(pokemon,{now:new Date()}),[{...r,sourceKeys:r.sourceKeys.filter(k=>k.source==='tcgdex'),priceKeys:[]}]);
  expect(db.select().from(catalogSourceKey).where(eq(catalogSourceKey.itemId,first.id)).all()).toEqual(before);
  applyBatch(db,createApplyRun(pokemon,{now:new Date()}),[{...r,sourceKeys:[...r.sourceKeys,{source:'tcgdex',externalId:'another'}]}]);
  expect(db.select().from(catalogCandidate).get()?.reason).toBe('Quell-Schlüssel ungültig');
  const sealedKeys=db.select().from(catalogPriceKey).where(eq(catalogPriceKey.variant,'')).all(); expect(sealedKeys.length).toBeGreaterThan(0);
  expect(sealedKeys.every(k=>k.source==='cardmarket' && k.field==='trend' || k.source==='tcgcsv' && k.field==='marketPrice')).toBe(true);
});
test('TCGplayer ID of the Pokémon source becomes tcgcsv keys per variant; a variant-specific ID wins; unmapped variant has none', async () => {
  const base = pokemonContext().ctx;
  // Explicitly synthetic TCGplayer IDs (recorded fixtures carry none).
  const ctx: LoaderContext = { ...base, async fetchJson(source, url, opts) {
    const value = await base.fetchJson(source, url, opts);
    if (url.includes('/cards/') && value && typeof value === 'object') {
      const card = value as { thirdParty?: Record<string, unknown>; variants_detailed?: { type: string; stamp?: string[]; thirdParty?: Record<string, unknown> }[] };
      card.thirdParty = { ...card.thirdParty, tcgplayer: 42382 };
      for (const v of card.variants_detailed ?? []) if (v.stamp?.includes('1st-edition')) v.thirdParty = { ...v.thirdParty, tcgplayer: 107004 };
    }
    return value;
  } };
  const card = (await records(ctx)).filter(r => r.type === 'card')[0];
  const usd = card.priceKeys.filter(k => k.source === 'tcgcsv');
  expect(usd).toContainEqual({ variant: 'holo', source: 'tcgcsv', field: 'marketPrice', externalId: '42382:Holofoil' });
  expect(usd).toContainEqual({ variant: 'firstEdition', source: 'tcgcsv', field: 'marketPrice', externalId: '107004:1st Edition Holofoil' });
  expect(card.origin).toMatchObject({ tcgplayerIds: 'tcgdex' });
  expect(pokemon.manifest.sources.tcgcsv).toMatchObject({ categoryId: 3 });
  // Ohne ID kein USD-Schlüssel (aufgezeichnete Antworten).
  expect((await records(pokemonContext().ctx)).filter(r => r.type === 'card').some(r => r.type === 'card' && r.priceKeys.some(k => k.source === 'tcgcsv'))).toBe(false);
});

// Spec Bilder B1b: die Bildbasis `image` des Kartendatensatzes wird ein Verweis ohne Sprache; ohne oder mit fremder Basis keiner.
test('card image base becomes a language-free TCGdex reference; foreign or missing bases give none', async () => {
  const cards = (await records(pokemonContext({ image: c => `https://assets.tcgdex.net/en/base/base1/${String(c.localId)}` }).ctx)).filter(r => r.type === 'card');
  expect(cards.length).toBeGreaterThan(0);
  for (const card of cards) expect(card).toMatchObject({ imageRef: `base/base1/${card.number}`, origin: { imageRef: 'tcgdex' } });
  for (const image of [undefined, 'https://evil.test/en/base/base1/4', 'https://assets.tcgdex.net/en/../x']) {
    const rows = (await records(pokemonContext({ image: () => image }).ctx)).filter(r => r.type === 'card');
    for (const card of rows) { expect(card.imageRef).toBeUndefined(); expect(card.origin.imageRef).toBeUndefined(); }
  }
  const db = await catalogDb(tmp(), cleanup);
  db.insert(catalogGame).values({ id: pokemon.manifest.id, kind: 'full', enabled: true, updatedAt: 'now' }).run();
  applyBatch(db, createApplyRun(pokemon, { now: new Date() }), await records(pokemonContext({ image: c => `https://assets.tcgdex.net/de/base/base1/${String(c.localId)}` }).ctx));
  const stored = db.select().from(catalogItem).all().filter(i => i.kind === 'card');
  expect(stored.every(i => i.imageRef === `base/base1/${i.number}` && i.fieldOrigin.imageRef === 'tcgdex')).toBe(true);
});
test('sealed USD keys require a verified pair; missing file preserves package keys', async () => {
  const { pokemonWithSealedMapping } = await import('./loader');
  const original = (await records(pokemonContext().ctx)).find(r => r.type === 'sealed')!;
  if (original.type !== 'sealed') throw new Error('fixture');
  const cm = Number(original.keys[0].externalId);
  const game = pokemonWithSealedMapping(new Map([[cm,{cm,tcgplayer:123,via:'both',pptRows:[1]}]]));
  const loaded: CatalogRecord[] = []; for await (const row of game.load(pokemonContext().ctx)) loaded.push(row);
  expect(loaded.find(r => r.type === 'sealed' && r.keys[0].externalId === String(cm))).toMatchObject({ priceKeys: [{source:'cardmarket',field:'trend',externalId:String(cm)}, {source:'tcgcsv',field:'marketPrice',externalId:'123:Normal'}], origin:{tcgplayerIds:'packbinder'} });
  const { readSealedMapping } = await import('./sealed-mapping');
  expect(readSealedMapping('/nonexistent/packbinder-mapping')).toEqual([]);
});
test('a source refresh without a private mapping retains the USD key already supplied by a package', async () => {
  const {pokemonWithSealedMapping} = await import('./loader');
  const game = pokemonWithSealedMapping(new Map());
  const rows: CatalogRecord[] = []; for await (const row of game.load(pokemonContext().ctx)) rows.push(row);
  const sealed = rows.find(r => r.type === 'sealed')!; if (sealed.type !== 'sealed') throw new Error('fixture');
  const db = await catalogDb(tmp(),cleanup); db.insert(catalogGame).values({id:'pokemon',kind:'full',enabled:true,updatedAt:'now'}).run();
  const fromPackage = {...sealed, priceKeys:[...sealed.priceKeys,{source:'tcgcsv',field:'marketPrice',externalId:'123:Normal'}]};
  applyBatch(db,createApplyRun(game,{now:new Date()}),[fromPackage]);
  const before = db.select().from(catalogPriceKey).all();
  expect(before).toContainEqual(expect.objectContaining({source:'tcgcsv',externalId:'123:Normal'}));
  expect(sealed.priceKeys.some(k => k.source === 'tcgcsv')).toBe(false);
  applyBatch(db,createApplyRun(game,{now:new Date()}),[sealed]);
  expect(db.select().from(catalogPriceKey).all()).toEqual(before);
  const old = {...game,manifest:{...game.manifest,sealedPriceKeys:game.manifest.sealedPriceKeys.filter(k => k.source !== 'tcgcsv')}};
  const oldDb = await catalogDb(tmp(),cleanup); oldDb.insert(catalogGame).values({id:'pokemon',kind:'full',enabled:true,updatedAt:'now'}).run();
  applyBatch(oldDb,createApplyRun(old,{now:new Date()}),[fromPackage]);
  expect(oldDb.select().from(catalogItem).all()).toHaveLength(0);
});
