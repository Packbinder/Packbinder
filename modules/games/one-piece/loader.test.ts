import { expect, test } from 'vitest';
import { cardsUrl, createOnePiece, onePiece, productCode, setName } from './loader';
import { manifest } from './manifest';
import responses from './fixtures/responses.json';
import cards from './fixtures/cards.json';
import recording from './fixtures/cards-recording.json';
import { checkContract } from '../../../tests/contract/check-contract';
import { collect, moduleContext } from '../../../tests/helpers/module-context';
import { createSealedModule } from '../_sealed/create-sealed-module';
import { gameManifestSchema } from '../../../src/core/modules/game-manifest';
import { catalogDb } from '../../../tests/helpers/catalog';
import { useTmpDir, useCleanup } from '../../../tests/helpers/tmp';
import { catalogCandidate, catalogGame, catalogItem, catalogPriceKey, catalogSet } from '../../../src/core/db/schema/catalog';
import { syncGame } from '../../../src/core/catalog/sync';
import * as games from '../../../src/core/modules/games';
import { vi, afterEach } from 'vitest';
import type { CatalogRecord } from '../../../src/core/catalog/records';
const tmp = useTmpDir(); const cleanup = useCleanup(); afterEach(() => vi.restoreAllMocks());
const singlesUrl = 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_18.json';
const sealedUrl = 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_nonsingles_18.json';
type Rows = CatalogRecord[]; type Card = Extract<CatalogRecord, { type: 'card' }>; type SetRecord = Extract<CatalogRecord, { type: 'set' }>;
const fixture = () => structuredClone({ ...responses, ...cards }) as Record<string, unknown>;
const cardRows = (rows: Rows) => rows.filter((r): r is Card => r.type === 'card');
const byProduct = (rows: Rows, id: string) => cardRows(rows).find(r => r.sourceKeys[0].externalId === id)!;
const setOf = (rows: Rows, exp: string) => rows.find((r): r is SetRecord => r.type === 'set' && r.keys[0].externalId === exp)!;
const cases = recording.cases;
const prints = (d: Record<string, unknown>) => d[cardsUrl] as Record<string, { card_id: string; pack_id: string; rarity: string }>;

test('code at the end of the Cardmarket name, also with a space; none for DON!! and codes in the middle', () => {
  expect(productCode('Synthetic Card (OP01-120)')).toBe('OP01-120');
  expect(productCode('Synthetic Card ( ST11-001)')).toBe('ST11-001');
  expect(productCode('Synthetic Card (P-038) ')).toBe('P-038');
  expect(productCode('DON!! (OP01)')).toBeUndefined();
  expect(productCode('Synthetic (OP01-120) Card')).toBeUndefined();
});

test('One Piece contract: every single is a card with set, number, name and Cardmarket price; sealed as before', async () => {
  const d = fixture(); expect(await checkContract(onePiece, moduleContext(d).ctx)).toEqual([]);
  const rows = await collect(onePiece, moduleContext(d).ctx);
  const all = cardRows(rows);
  expect(all).toHaveLength((d[singlesUrl] as { products: unknown[] }).products.length);
  expect(all.every(c => c.variants.join() === 'normal' && !c.imageRef && c.setKey.source === 'cardmarket' && c.sourceKeys.length === 1)).toBe(true);
  expect(all.every(c => c.priceKeys.length === 1 && c.priceKeys[0].field === 'trend' && c.priceKeys[0].externalId === c.sourceKeys[0].externalId)).toBe(true);
  // Origins (Befund 1): keys, name and number from Cardmarket, rarity from punk-records, nothing else from punk-records.
  expect(all.every(c => c.origin.keys === 'cardmarket' && c.origin.number === 'cardmarket' && c.origin.nameEn === 'cardmarket' && c.origin.variants === 'packbinder')).toBe(true);
  expect(all.filter(c => c.rarity).every(c => c.origin.rarity === 'punkrecords')).toBe(true);
  const unique = byProduct(rows, cases.unique[0]);
  expect([unique.number, unique.nameEn, unique.rarity]).toEqual(['OP01-004', 'Synthetic Card 0', 'R']);
  const spaced = byProduct(rows, cases.spaced[0]);
  expect([spaced.number, spaced.nameEn]).toEqual(['ST11-001', 'Synthetic Card 6']);
  // Several products per code in one expansion: the product ID, never a rank.
  expect(cases.multi.map(id => byProduct(rows, id).number)).toEqual(cases.multi.map(id => 'OP01-070·' + id));
  expect(byProduct(rows, cases.ambiguous[0]).rarity).toBe('? R / SP');
  expect([byProduct(rows, cases.noCode[0]).number, byProduct(rows, cases.noCode[0]).rarity]).toEqual(['CM' + cases.noCode[0], undefined]);
  expect([byProduct(rows, cases.missing[0]).number, byProduct(rows, cases.missing[0]).rarity]).toEqual(['P-038', undefined]);
  expect(rows.filter(r => r.type === 'set-complete')).toHaveLength(rows.filter(r => r.type === 'set').length);
  // Sealed is what the former sealed-only module produced, plus the set where the set name comes from the table.
  const before = await collect(createSealedModule(gameManifestSchema.parse({ ...manifest, kind: 'sealed', variants: [], priceKeys: {}, sources: { cardmarket: manifest.sources.cardmarket } })), moduleContext(responses).ctx);
  const sealed = rows.filter((r): r is Extract<CatalogRecord, { type: 'sealed' }> => r.type === 'sealed');
  const withoutSet = ({ setKey, origin, ...r }: (typeof sealed)[number]) => { void setKey; const { setKey: own, ...rest } = origin; void own; return { ...r, origin: rest }; };
  expect(sealed.map(withoutSet)).toEqual(before);
  expect(sealed.filter(s => s.setKey).map(s => s.setKey!.externalId).sort()).toEqual(expect.arrayContaining(['5229', '5484']));
  expect(sealed.filter(s => s.setKey).every(s => ['5229', '5484', '5427'].includes(s.setKey!.externalId) && s.origin.setKey === 'packbinder')).toBe(true);
  expect(sealed.some(s => s.keys[0].externalId && !s.setKey && (responses[sealedUrl].products.find(p => String(p.idProduct) === s.keys[0].externalId)?.idExpansion === 5244))).toBe(true);
});

test('set names: table (Cardmarket), rule 2 from punk-records with (Non-English), fallback; sealed only at table sets', async () => {
  const rows = await collect(onePiece, moduleContext(fixture()).ctx);
  expect([setOf(rows, '5229').nameEn, setOf(rows, '5229').code, setOf(rows, '5229').origin.nameEn, setOf(rows, '5229').origin.code]).toEqual(['Romance Dawn', 'CM5229', 'cardmarket', 'packbinder']);
  expect([setOf(rows, '6678').nameEn, setOf(rows, '6678').origin.nameEn]).toEqual(['Synthetic Pack 8 [OP-16]', 'punkrecords']);
  expect([setOf(rows, '5244').nameEn, setOf(rows, '5244').origin.nameEn]).toEqual(['Cardmarket 5244', 'packbinder']);
  // Without a table entry: 5484 sells only Non-English sealed, 5229 English; both get the pack title, neither gets sealed attached.
  const bare = await collect(createOnePiece({}), moduleContext(fixture()).ctx);
  expect([setOf(bare, '5484').nameEn, setOf(bare, '5484').origin.nameEn]).toEqual(['Synthetic Pack 2 [OP-01] (Non-English)', 'punkrecords']);
  expect(setOf(bare, '5229').nameEn).toBe('Synthetic Pack 2 [OP-01]');
  expect(bare.some(r => r.type === 'sealed' && r.setKey)).toBe(false);
  // Rule 2 thresholds: at least 60 % of the codes, the runner-up below 90 % of the leader; a pack without label shows its title alone.
  const pack = (id: string, label: string | null = 'X-1') => ({ id, title_parts: { title: 'Synthetic ' + id, label } });
  const ps = (codes: Record<string, string>) => new Map(Object.entries(codes).map(([c, p]) => [c, [{ card_id: c, pack_id: p, rarity: 'Rare' }]]));
  const packs = { a: pack('a', null), b: pack('b') };
  expect(setName('1', ['C-1', 'C-2', 'C-3', 'C-4', 'C-5'], ps({ 'C-1': 'a', 'C-2': 'a', 'C-3': 'a', 'C-4': 'b' }), packs, false, {})).toEqual({ name: 'Synthetic a', origin: 'punkrecords' });
  expect(setName('1', ['C-1', 'C-2', 'C-3', 'C-4', 'C-5'], ps({ 'C-1': 'a', 'C-2': 'a', 'C-3': 'b', 'C-4': 'b' }), packs, false, {})).toEqual({ name: 'Cardmarket 1', origin: 'packbinder' });
  expect(setName('1', ['C-1', 'C-2', 'C-3', 'C-4', 'C-5'], ps({ 'C-1': 'a', 'C-2': 'a', 'C-3': 'a', 'C-4': 'b', 'C-5': 'b' }), packs, false, {})).toEqual({ name: 'Synthetic a', origin: 'punkrecords' });
  expect(setName('1', [], new Map(), packs, true, {})).toEqual({ name: 'Cardmarket 1', origin: 'packbinder' });
});

test('rarity: a value nobody knows stays open, also beside a known one', async () => {
  const d = fixture(); const p = prints(d);
  for (const k of Object.keys(p).filter(k => k.startsWith('OP01-004'))) p[k].rarity = 'Mystery';
  const ambiguous = Object.keys(p).filter(k => k.startsWith('OP01-035'));
  for (const k of ambiguous) p[k].rarity = k === ambiguous[0] ? 'Rare' : 'Mystery';
  const rows = await collect(onePiece, moduleContext(d).ctx);
  expect(byProduct(rows, cases.unique[0]).rarity).toBe('?');
  expect(byProduct(rows, cases.ambiguous[0]).rarity).toBe('? R');
});

test('without punk-records the run fails before any record', async () => {
  for (const missing of [cardsUrl, 'https://raw.githubusercontent.com/buhbbl/punk-records/main/english/packs.json']) {
    const d = fixture(); delete d[missing]; const rows: Rows = [];
    await expect((async () => { for await (const r of onePiece.load(moduleContext(d).ctx)) rows.push(r); })()).rejects.toThrow();
    expect(rows).toEqual([]);
  }
  const d = fixture(); (d[cardsUrl] as Record<string, unknown>)['OP01-004'] = { card_id: 'OP01-004' };
  await expect(collect(onePiece, moduleContext(d).ctx)).rejects.toThrow();
});

async function sync(dir: string, data: () => Record<string, unknown>) {
  return syncGame({ dataDir: dir, gameId: 'one-piece', version: 'test', signal: new AbortController().signal, sleep: async () => {}, batchSleep: async () => {},
    fetchImpl: async url => { const d = data(); if (!(String(url) in d)) throw Error('Unexpected URL ' + url); return Response.json(d[String(url)]); } });
}
test('three syncs: a product of a three-product code leaves and returns without duplicate or renumbering; a new rarity rewrites the set', async () => {
  const dir = tmp(); const db = await catalogDb(dir, cleanup); db.insert(catalogGame).values({ id: 'one-piece', kind: 'full', enabled: true, updatedAt: 'now' }).run();
  let current = fixture();
  await sync(dir, () => current);
  const items = () => db.select().from(catalogItem).all().filter(i => i.kind === 'card');
  const first = new Map(items().map(i => [i.id, i.number]));
  expect([...first.values()]).toEqual(expect.arrayContaining(cases.multi.map(id => 'OP01-070·' + id)));
  current = fixture(); const products = (current[singlesUrl] as { products: { idProduct: number }[] }).products;
  products.splice(products.findIndex(p => String(p.idProduct) === cases.multi[1]), 1);
  await sync(dir, () => current);
  expect(items().filter(i => first.has(i.id)).every(i => i.number === first.get(i.id))).toBe(true);
  current = fixture(); await sync(dir, () => current);
  expect(new Map(items().map(i => [i.id, i.number]))).toEqual(first);
  expect(db.select().from(catalogCandidate).all()).toEqual([]);
  // A changed rarity in punk-records reaches the card although Cardmarket is unchanged.
  current = fixture(); for (const k of Object.keys(prints(current)).filter(k => k.startsWith('OP01-004'))) prints(current)[k].rarity = 'SuperRare';
  await sync(dir, () => current);
  expect(items().find(i => i.number === 'OP01-004')!.rarity).toBe('SR');
});

test('existing sealed objects keep their IDs and prices when One Piece gets cards', async () => {
  const dir = tmp(); const db = await catalogDb(dir, cleanup); db.insert(catalogGame).values({ id: 'one-piece', kind: 'sealed', enabled: true, updatedAt: 'now' }).run();
  const old = { ...createSealedModule(gameManifestSchema.parse({ ...manifest, kind: 'sealed', variants: [], priceKeys: {}, sources: { cardmarket: manifest.sources.cardmarket } })) };
  const registered = games.gameModules();
  vi.spyOn(games, 'gameModules').mockReturnValue(registered.map(m => m.manifest.id === 'one-piece' ? { ...old, manifest } : m));
  await sync(dir, () => fixture());
  const sealed = () => db.select().from(catalogItem).all().filter(i => i.kind === 'sealed').map(i => i.id).sort();
  const prices = () => db.select().from(catalogPriceKey).all().filter(p => sealed().includes(p.itemId)).map(p => p.itemId + p.externalId + p.field).sort();
  const before = sealed(); const beforePrices = prices(); expect(before.length).toBeGreaterThan(5);
  vi.mocked(games.gameModules).mockReturnValue(registered);
  db.update(catalogGame).set({ kind: 'full' }).run();
  await sync(dir, () => fixture());
  expect(sealed()).toEqual(before); expect(prices()).toEqual(beforePrices);
  expect(db.select().from(catalogItem).all().filter(i => i.kind === 'sealed' && i.setId).length).toBeGreaterThan(0);
  expect(db.select().from(catalogSet).all().length).toBeGreaterThan(0);
});
