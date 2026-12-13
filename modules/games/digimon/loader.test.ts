import { afterEach, expect, test, vi } from 'vitest';
import { cardsUrl, createDigimon, digimon, productCode, rarityOf, setName } from './loader';
import { manifest } from './manifest';
import { modules } from '../index';
import responses from './fixtures/responses.json';
import cards from './fixtures/cards.json';
import recording from './fixtures/cards-recording.json';
import { checkContract } from '../../../tests/contract/check-contract';
import { collect, moduleContext } from '../../../tests/helpers/module-context';
import { createSealedModule } from '../_sealed/create-sealed-module';
import { gameManifestSchema } from '../../../src/core/modules/game-manifest';
import { catalogDb } from '../../../tests/helpers/catalog';
import { useTmpDir, useCleanup } from '../../../tests/helpers/tmp';
import { catalogCandidate, catalogGame, catalogItem } from '../../../src/core/db/schema/catalog';
import { syncGame } from '../../../src/core/catalog/sync';
import type { CatalogRecord } from '../../../src/core/catalog/records';
// Spec Digimon und Vanguard §2.2 and Abnahme 1: Cardmarket singles with the code from the name, rarity and set names from digimoncard.io.
const tmp = useTmpDir(); const cleanup = useCleanup(); afterEach(() => vi.restoreAllMocks());
const singlesUrl = 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_17.json';
const sealedUrl = 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_nonsingles_17.json';
type Rows = CatalogRecord[]; type Card = Extract<CatalogRecord, { type: 'card' }>; type SetRecord = Extract<CatalogRecord, { type: 'set' }>;
type Sealed = Extract<CatalogRecord, { type: 'sealed' }>;
const fixture = () => structuredClone({ ...responses, ...cards }) as Record<string, unknown>;
const cardRows = (rows: Rows) => rows.filter((r): r is Card => r.type === 'card');
const byProduct = (rows: Rows, id: string) => cardRows(rows).find(r => r.sourceKeys[0].externalId === id)!;
const setOf = (rows: Rows, exp: string) => rows.find((r): r is SetRecord => r.type === 'set' && r.keys[0].externalId === exp)!;
const api = (d: Record<string, unknown>) => d[cardsUrl] as { id: string; rarity: string; set_name: string[] }[];
const cases = recording.cases;

test('Digimon is a registered full game with Cardmarket prices and the digimoncard.io source', () => {
  expect(modules).toContain(digimon);
  expect(manifest).toMatchObject({ id: 'digimon', kind: 'full', primarySource: 'cardmarket', names: { de: 'Digimon', en: 'Digimon' } });
  expect(manifest.sources.cardmarket.idGame).toBe(17); expect(Object.keys(manifest.sources).sort()).toEqual(['cardmarket', 'digimoncardio']);
  expect(manifest.priceKeys).toEqual({ normal: [{ source: 'cardmarket', field: 'trend' }] });
  expect(manifest.sealedCategories.map).toEqual({ 'Digimon Booster': 'booster', 'Digimon Booster Boxes': 'display', 'Digimon Starter Decks': 'deck', 'Digimon Promo Products': 'box_collection' });
});

test('code at the end of the Cardmarket name, also with a space; none for tokens and codes in the middle', () => {
  expect(productCode('Synthetic Card (BT1-010)')).toBe('BT1-010');
  expect(productCode('Synthetic Card ( P-021) ')).toBe('P-021');
  expect(productCode('Synthetic Card (LM-35)')).toBe('LM-35');
  expect(productCode('Synthetic Card (EX13-072)')).toBe('EX13-072');
  expect(productCode('Synthetic Token (ST22-T01)')).toBeUndefined();
  expect(productCode('Synthetic (Token)')).toBeUndefined();
  expect(productCode('Synthetic (BT1-010) Card')).toBeUndefined();
});

test('rarity in capitals from either spelling; Unknown, a code missing in the API and an unknown value stay open without candidates', () => {
  const cardsOf = (entries: [string, string][]) => new Map(entries.map(([id, rarity]) => [id, { id, rarity, set_name: [] }]));
  const known = cardsOf([['A-01', 'sr'], ['A-02', 'SEC'], ['A-03', 'p'], ['A-04', 'UR'], ['A-05', 'Unknown'], ['A-06', 'Mystery'], ['A-07', 'c']]);
  expect(['A-01', 'A-02', 'A-03', 'A-04', 'A-07'].map(c => rarityOf(c, known))).toEqual(['SR', 'SEC', 'P', 'UR', 'C']);
  expect(['A-05', 'A-06', 'A-99'].map(c => rarityOf(c, known))).toEqual(['?', '?', '?']);
  expect(rarityOf(undefined, known)).toBeUndefined();
});

test('Digimon contract: every single is a card with set, number, name, rarity and Cardmarket price', async () => {
  const d = fixture(); expect(await checkContract(digimon, moduleContext(d).ctx)).toEqual([]);
  const rows = await collect(digimon, moduleContext(d).ctx);
  const all = cardRows(rows);
  expect(all).toHaveLength((d[singlesUrl] as { products: unknown[] }).products.length);
  expect(all.every(c => c.variants.join() === 'normal' && !c.imageRef && c.setKey.source === 'cardmarket' && c.sourceKeys.length === 1)).toBe(true);
  expect(all.every(c => c.priceKeys.length === 1 && c.priceKeys[0].field === 'trend' && c.priceKeys[0].externalId === c.sourceKeys[0].externalId)).toBe(true);
  // Origins: keys, name and number from Cardmarket, rarity from digimoncard.io, nothing else from it.
  expect(all.every(c => c.origin.keys === 'cardmarket' && c.origin.number === 'cardmarket' && c.origin.nameEn === 'cardmarket' && c.origin.variants === 'packbinder')).toBe(true);
  expect(all.filter(c => c.rarity).every(c => c.origin.rarity === 'digimoncardio')).toBe(true);
  const card = (id: string) => { const c = byProduct(rows, id); return [c.number, c.nameEn, c.rarity]; };
  expect(card(cases.unique[0])).toEqual(['BT5-002', 'Synthetic Card 0', 'U']);
  expect(card(cases.lower[0])).toEqual(['BT5-001', 'Synthetic Card 1', 'U']);
  // Several products per code in one expansion: the product ID, never a rank.
  expect(cases.multi.map(id => byProduct(rows, id).number)).toEqual(cases.multi.map(id => 'BT5-081·' + id));
  expect(cases.multi.every(id => byProduct(rows, id).rarity === 'SR')).toBe(true);
  expect(card(cases.unknown[0])).toEqual(['EX13-072', 'Synthetic Card 5', '?']);
  expect(card(cases.missing[0])).toEqual(['LM-35', 'Synthetic Card 6', '?']);
  expect(card(cases.noCode[0])).toEqual(['CM' + cases.noCode[0], 'Synthetic Card 7', undefined]);
  expect(rows.filter(r => r.type === 'set-complete')).toHaveLength(rows.filter(r => r.type === 'set').length);
});

test('set names: table (Cardmarket), rule 2 from digimoncard.io with codes in several sets, fallback; sealed only at table sets', async () => {
  const rows = await collect(digimon, moduleContext(fixture()).ctx);
  const set = (exp: string) => { const s = setOf(rows, exp); return [s.nameEn, s.code, s.origin.nameEn, s.origin.code]; };
  expect(set('4990')).toEqual(['Battle Of Omni', 'CM4990', 'cardmarket', 'packbinder']);
  // 5251: one code stands in five sets, the other in one; both list Synthetic Set 4, which wins with 2 of 2 codes.
  expect(api(fixture()).find(c => c.id === 'BT1-063')!.set_name.length).toBeGreaterThan(1);
  expect(set('5251')).toEqual(['Synthetic Set 4', 'CM5251', 'digimoncardio', 'packbinder']);
  // 4985: two sets carry every code (a tie), so neither reaches the 90 % gap.
  expect(set('4985')).toEqual(['Cardmarket 4985', 'CM4985', 'packbinder', 'packbinder']);
  expect(set('5017')).toEqual(['Cardmarket 5017', 'CM5017', 'packbinder', 'packbinder']);
  // Sealed is what a sealed-only module produces, plus the set where the set name comes from the table.
  const before = await collect(createSealedModule(gameManifestSchema.parse({ ...manifest, kind: 'sealed', variants: [], priceKeys: {}, sources: { cardmarket: manifest.sources.cardmarket } })), moduleContext(responses).ctx);
  const sealed = rows.filter((r): r is Sealed => r.type === 'sealed');
  const withoutSet = ({ setKey, origin, ...r }: Sealed) => { void setKey; const { setKey: own, ...rest } = origin; void own; return { ...r, origin: rest }; };
  expect(sealed.map(withoutSet)).toEqual(before);
  const expansionOf = (s: Sealed) => responses[sealedUrl].products.find(p => String(p.idProduct) === s.keys[0].externalId)?.idExpansion;
  expect(sealed.filter(s => s.setKey).map(s => s.setKey!.externalId)).toEqual(sealed.filter(s => expansionOf(s) === 4990).map(() => '4990'));
  expect(sealed.filter(s => s.setKey).length).toBeGreaterThan(0);
  expect(sealed.filter(s => s.setKey).every(s => s.origin.setKey === 'packbinder')).toBe(true);
  expect(sealed.some(s => expansionOf(s) === 4985 && !s.setKey)).toBe(true);
  // Without a table entry 4990 gets its digimoncard.io set and no sealed.
  const bare = await collect(createDigimon({}), moduleContext(fixture()).ctx);
  expect([setOf(bare, '4990').nameEn, setOf(bare, '4990').origin.nameEn]).toEqual(['Synthetic Set 3', 'digimoncardio']);
  expect(bare.some(r => r.type === 'sealed' && r.setKey)).toBe(false);
});

test('rule 2 thresholds: at least 60 % of the distinct codes, the runner-up below 90 % of the leader, every listed set votes', () => {
  const cardsOf = (sets: Record<string, string[]>) => new Map(Object.entries(sets).map(([id, set_name]) => [id, { set_name }]));
  const five = ['C-1', 'C-2', 'C-3', 'C-4', 'C-5'];
  expect(setName('1', five, cardsOf({ 'C-1': ['a'], 'C-2': ['a'], 'C-3': ['a'], 'C-4': ['b'] }), {})).toEqual({ name: 'a', origin: 'digimoncardio' });
  expect(setName('1', five, cardsOf({ 'C-1': ['a'], 'C-2': ['a'], 'C-3': ['b'], 'C-4': ['b'] }), {})).toEqual({ name: 'Cardmarket 1', origin: 'packbinder' });
  // A code in two sets votes for both: b reaches 3 of 3 for a, so a has no lead.
  expect(setName('1', five, cardsOf({ 'C-1': ['a', 'b'], 'C-2': ['a', 'b'], 'C-3': ['a', 'b'] }), {})).toEqual({ name: 'Cardmarket 1', origin: 'packbinder' });
  expect(setName('1', five, cardsOf({ 'C-1': ['a', 'b'], 'C-2': ['a'], 'C-3': ['a'], 'C-4': ['a', 'a'] }), {})).toEqual({ name: 'a', origin: 'digimoncardio' });
  // The same code twice counts once.
  expect(setName('1', ['C-1', 'C-1', 'C-1', 'C-2'], cardsOf({ 'C-1': ['a'] }), {})).toEqual({ name: 'Cardmarket 1', origin: 'packbinder' });
  expect(setName('1', [], new Map(), {})).toEqual({ name: 'Cardmarket 1', origin: 'packbinder' });
  expect(setName('1', [], new Map(), { 1: 'Table' })).toEqual({ name: 'Table', origin: 'cardmarket' });
});

test('without the API the run fails before any record; an invalid entry fails as well', async () => {
  const d = fixture(); delete d[cardsUrl]; const rows: Rows = [];
  await expect((async () => { for await (const r of digimon.load(moduleContext(d).ctx)) rows.push(r); })()).rejects.toThrow();
  expect(rows).toEqual([]);
  const broken = fixture(); (broken[cardsUrl] as unknown[]).push({ id: 'not a code', rarity: 'C', set_name: [] });
  await expect(collect(digimon, moduleContext(broken).ctx)).rejects.toThrow();
});

async function sync(dir: string, data: () => Record<string, unknown>) {
  return syncGame({ dataDir: dir, gameId: 'digimon', version: 'test', signal: new AbortController().signal, sleep: async () => {}, batchSleep: async () => {},
    fetchImpl: async url => { const d = data(); if (!(String(url) in d)) throw Error('Unexpected URL ' + url); return Response.json(d[String(url)]); } });
}
test('a second sync with a changed rarity rewrites the set although Cardmarket is unchanged; numbers stay', async () => {
  const dir = tmp(); const db = await catalogDb(dir, cleanup); db.insert(catalogGame).values({ id: 'digimon', kind: 'full', enabled: true, updatedAt: 'now' }).run();
  await sync(dir, fixture);
  const items = () => db.select().from(catalogItem).all().filter(i => i.kind === 'card');
  const first = new Map(items().map(i => [i.id, i.number]));
  expect(items().find(i => i.number === 'BT5-002')!.rarity).toBe('U');
  const changed = fixture(); api(changed).find(c => c.id === 'BT5-002')!.rarity = 'sec';
  await sync(dir, () => changed);
  expect(items().find(i => i.number === 'BT5-002')!.rarity).toBe('SEC');
  expect(new Map(items().map(i => [i.id, i.number]))).toEqual(first);
  expect(db.select().from(catalogCandidate).all()).toEqual([]);
});
