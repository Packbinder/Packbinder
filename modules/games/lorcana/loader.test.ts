import { expect, test } from 'vitest';
import { lorcana } from './loader';
import responses from './fixtures/responses.json';
import recording from './fixtures/recording.json';
import { checkContract } from '../../../tests/contract/check-contract';
import { collect, moduleContext } from '../../../tests/helpers/module-context';
import { catalogDb } from '../../../tests/helpers/catalog';
import { applyBatch, createApplyRun } from '../../../src/core/catalog/apply';
import { catalogGame, catalogItem, catalogPriceKey } from '../../../src/core/db/schema/catalog';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
const tmp = useTmpDir(); const cleanup = useCleanup();
const enUrl = 'https://lorcanajson.org/files/current/en/allCards.json';
const singleUrl = 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_19.json';
const sealedUrl = 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_nonsingles_19.json';
function fixture() {
  const data = structuredClone(responses);
  // Fixture labels are synthetic. Only this test adapter maps category indices to the source vocabulary.
  for (const p of data[sealedUrl].products) p.categoryName = recording.categories[Number(p.categoryName.split(' ').at(-1))];
  return data;
}
test('Lorcana contract, German names and source rights; no texts leave the loader', async () => {
  expect(await checkContract(lorcana, moduleContext(fixture()).ctx)).toEqual([]);
  expect(Object.keys(lorcana.manifest.sealedCategories.map).every(key => recording.categories.includes(key))).toBe(true);
  const data = fixture(); Object.assign(data[enUrl].cards[0], { text: 'Synthetic secret text', abilities: ['Synthetic secret text'], story: 'Synthetic secret text' });
  const rows = await collect(lorcana, moduleContext(data).ctx);
  expect(rows.filter(r => r.type === 'card')).toHaveLength(6);
  expect(rows.find(r => r.type === 'card' && r.nameEn === 'Synthetic EN 1')).toMatchObject({ nameEn: 'Synthetic EN 1', nameDe: 'Synthetic DE 1', origin: { number: 'lorcanajson', setKey: 'packbinder', priceKeys: 'packbinder' } });
  expect(JSON.stringify(rows)).not.toContain('Synthetic secret text');
});
test('variant suffixes, promo grouping and missing number give lossless distinct catalog prints', async () => {
  const rows = await collect(lorcana, moduleContext(fixture()).ctx); const cards = rows.filter(r => r.type === 'card');
  expect(cards.map(c => c.number)).toEqual(expect.arrayContaining(['4a', '4b', 'Synthetic-Promo-22', 'ID3551']));
  const db = await catalogDb(tmp(), cleanup); db.insert(catalogGame).values({ id: 'lorcana', kind: 'full', enabled: true, updatedAt: 'now' }).run();
  const run = createApplyRun(lorcana, { now: new Date() }); applyBatch(db, run, rows);
  expect(run.result().candidates.created).toBe(0);
  expect(db.select().from(catalogItem).all().filter(i => i.kind === 'card')).toHaveLength(6);
  const expected = cards.flatMap(c => c.priceKeys.filter(k => k.source === 'cardmarket'));
  expect(expected.length).toBeGreaterThan(0);
  const actual = db.select().from(catalogPriceKey).all().filter(k => k.source === 'cardmarket');
  for (const key of expected) expect(actual).toContainEqual(expect.objectContaining(key));

});
test('foil-only print has only foil / trend-foil; missing Cardmarket ID has no invented price', async () => {
  const cards = (await collect(lorcana, moduleContext(fixture()).ctx)).filter(r => r.type === 'card');
  const foilOnly = cards.find(c => c.nameEn === 'Synthetic EN 4')!;
  expect(foilOnly.variants).toEqual(['foil']);
  expect(foilOnly.priceKeys).toEqual([{ variant: 'foil', source: 'cardmarket', externalId: String(responses[enUrl].cards[3].externalLinks!.cardmarketId), field: 'trend-foil' }]);
  const noCm = cards.find(c => c.nameEn === 'Synthetic EN 5')!;
  expect(noCm.priceKeys).toEqual([]); expect(noCm.sourceKeys).toHaveLength(1);
});
test('sealed set is inferred only from a unique leading vote, with an empty variant price key', async () => {
  const data = fixture(); const first = data[enUrl].cards[0]; const second = data[enUrl].cards.find(c => c.setCode !== first.setCode && c.externalLinks?.cardmarketId)!;
  data[singleUrl].products = [{ idProduct: first.externalLinks!.cardmarketId, idExpansion: 900000091 }];
  data[sealedUrl].products = [{ idProduct: 900000092, idExpansion: 900000091, name: 'Synthetic Sealed', categoryName: 'Lorcana Booster' }];
  let rows = await collect(lorcana, moduleContext(data).ctx);
  expect(rows.find(r => r.type === 'sealed')).toMatchObject({ setKey: { source: 'lorcanajson', externalId: first.setCode }, priceKeys: [{ source: 'cardmarket', externalId: '900000092', field: 'trend' }] });
  const db = await catalogDb(tmp(), cleanup); db.insert(catalogGame).values({ id: 'lorcana', kind: 'full', enabled: true, updatedAt: 'now' }).run();
  applyBatch(db, createApplyRun(lorcana, { now: new Date() }), rows);
  expect(db.select().from(catalogPriceKey).all()).toContainEqual(expect.objectContaining({ variant: '', externalId: '900000092', field: 'trend' }));
  data[singleUrl].products.push({ idProduct: second.externalLinks!.cardmarketId, idExpansion: 900000091 });
  rows = await collect(lorcana, moduleContext(data).ctx);
  expect(rows.find(r => r.type === 'sealed')).not.toHaveProperty('setKey');
});
test('bad individual cards are counted without dropping the remainder or set completion', async () => {
  const data = fixture(); data[enUrl].cards[0].fullName = '';
  const c = moduleContext(data); const rows = await collect(lorcana, c.ctx);
  expect(rows.filter(r => r.type === 'card')).toHaveLength(5);
  expect(rows.filter(r => r.type === 'set-complete')).toHaveLength(4);
  expect(c.logs.map(l => JSON.parse(l)).filter(l => l.invalid)).toEqual([{ invalid: { source: 'lorcanajson', externalId: String(data[enUrl].cards[0].id), reason: 'schema' } }]);
});

test('null counts as a missing optional field; one schema-invalid set skips only itself and its cards', async () => {
  const data = fixture(); const en = data[enUrl] as unknown as { sets: Record<string, unknown>; cards: Record<string, unknown>[] };
  en.sets['16'] = { name: 'Synthetic Set 16', releaseDate: null };
  en.cards.push({ id: 900000116, setCode: '16', fullName: 'Synthetic EN 16', number: null, rarity: null, variant: null, promoGrouping: null, foilTypes: ['None', 'Silver'] });
  en.sets['17'] = { name: '' };
  en.cards.push({ id: 900000117, setCode: '17', fullName: 'Synthetic EN 17', number: 1, foilTypes: ['None'] });
  expect(await checkContract(lorcana, moduleContext(data).ctx)).toEqual([]);
  const c = moduleContext(data); const rows = await collect(lorcana, c.ctx);
  const sets = rows.filter(r => r.type === 'set');
  const set16 = sets.find(s => s.keys.some(k => k.externalId === '16'))!;
  expect(set16).toBeDefined();
  expect(set16.releaseDate).toBeUndefined();
  expect(set16.origin).not.toHaveProperty('releaseDate');
  expect(set16.itemCount).toBe(1);
  expect(sets.some(s => s.keys.some(k => k.externalId === '17'))).toBe(false);
  const cards = rows.filter(r => r.type === 'card');
  const card16 = cards.find(cd => cd.nameEn === 'Synthetic EN 16')!;
  expect(card16).toBeDefined();
  expect(card16.number).toBe('ID900000116');
  expect(card16.rarity).toBeUndefined();
  expect(cards.some(cd => cd.nameEn === 'Synthetic EN 17')).toBe(false);
  expect(rows.filter(r => r.type === 'set-complete' && r.setKey.externalId === '17')).toHaveLength(0);
  expect(JSON.parse(c.logs.find(l => JSON.parse(l).invalid?.externalId === '17')!)).toEqual({ invalid: { source: 'lorcanajson', externalId: '17', reason: 'schema' } });
});

test('a file that is no catalog at all still aborts the run', async () => {
  const data = fixture(); (data as Record<string, unknown>)[enUrl] = { unexpected: true };
  await expect(collect(lorcana, moduleContext(data).ctx)).rejects.toThrow('Ungültiges Katalogformat');
});

test('complete unchanged sets skip cards; an equal-count content change reloads only its set', async () => {
  const baseline = (await collect(lorcana, moduleContext(fixture()).ctx)).filter(r => r.type === 'set');
  const context = (data: ReturnType<typeof fixture>) => {
    const c = moduleContext(data);
    c.ctx.known.setState = async key => {
      const set = baseline.find(s => s.keys.some(k => k.externalId === key.externalId))!;
      return { status: 'complete', itemCount: set.itemCount!, detailHash: set.detailHash!, detailsAt: 'now' };
    };
    return c;
  };
  const unchanged = await collect(lorcana, context(fixture()).ctx);
  expect(unchanged.filter(r => r.type === 'card' || r.type === 'set-complete')).toEqual([]);
  const data = fixture(); const first = data[enUrl].cards[0]; first.fullName = 'Synthetic corrected name';
  const changed = await collect(lorcana, context(data).ctx);
  const expectedCount = data[enUrl].cards.filter(c => c.setCode === first.setCode).length;
  const cards = changed.filter(r => r.type === 'card');
  expect(cards).toHaveLength(expectedCount);
  expect(cards.every(c => c.setKey.externalId === first.setCode)).toBe(true);
  expect(cards).toContainEqual(expect.objectContaining({ nameEn: 'Synthetic corrected name' }));
  expect(changed.filter(r => r.type === 'set-complete')).toEqual([{ type: 'set-complete', setKey: { source: 'lorcanajson', externalId: first.setCode } }]);
});
test('TCGplayer ID from LorcanaJSON gives Normal and Cold Foil keys; no ID, no USD key', async () => {
  const data = fixture();
  // Explicitly synthetic TCGplayer ID (recorded fixtures carry none).
  const first = data[enUrl].cards[0] as { externalLinks?: Record<string, unknown> }; first.externalLinks = { ...first.externalLinks, tcgPlayerId: 485360 };
  const cards = (await collect(lorcana, moduleContext(data).ctx)).filter(r => r.type === 'card');
  const keyed = cards.find(c => c.nameEn === 'Synthetic EN 1')!;
  expect(keyed.priceKeys.filter(k => k.source === 'tcgcsv')).toEqual(keyed.variants.map(variant => ({ variant, source: 'tcgcsv', field: 'marketPrice', externalId: variant === 'normal' ? '485360:Normal' : '485360:Cold Foil' })));
  expect(keyed.origin).toMatchObject({ tcgplayerIds: 'lorcanajson' });
  expect(cards.filter(c => c !== keyed).some(c => c.priceKeys.some(k => k.source === 'tcgcsv'))).toBe(false);
});

// Spec Bilder B1b: `images.full`/`images.thumbnail` werden ein Verweis aus zwei Pfaden; fremde Hosts geben keinen.
test('LorcanaJSON image URLs become one reference with full and thumbnail path; foreign hosts give none', async () => {
  const data = fixture(); const cards = data[enUrl].cards as Record<string, unknown>[];
  const base = 'https://api.lorcana.ravensburger.com/images/en/set3/';
  cards[0].images = { full: `${base}4_aaa.jpg`, thumbnail: `${base}4_bbb.jpg`, foilMask: `${base}4_ccc.jpg` };
  cards[1].images = { full: 'https://evil.test/images/en/set3/4_aaa.jpg', thumbnail: `${base}4_bbb.jpg` };
  const rows = (await collect(lorcana, moduleContext(data).ctx)).filter(r => r.type === 'card');
  const first = rows.find(r => r.type === 'card' && r.nameEn === cards[0].fullName); const second = rows.find(r => r.type === 'card' && r.nameEn === cards[1].fullName);
  expect(first).toMatchObject({ imageRef: 'en/set3/4_aaa.jpg|en/set3/4_bbb.jpg', origin: { imageRef: 'lorcanajson' } });
  expect(second?.type === 'card' && second.imageRef).toBeFalsy();
});

test('a real number with null variant, promo grouping and external links stays a numbered card without price keys', async () => {
  const data = fixture();
  const en = data[enUrl] as unknown as { sets: Record<string, unknown>; cards: Record<string, unknown>[] };
  en.sets['16'] = { name: 'Synthetic Set 16' };
  en.cards.push({ id: 900000118, setCode: '16', fullName: 'Synthetic EN 18', number: 18, variant: null, promoGrouping: null, externalLinks: null, foilTypes: ['None'] });
  const rows = await collect(lorcana, moduleContext(data).ctx);
  expect(rows.find(r => r.type === 'card' && r.nameEn === 'Synthetic EN 18')).toMatchObject({ number: '18', priceKeys: [] });
});
