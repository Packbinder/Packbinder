import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../../tests/helpers/tmp';
import { catalogGame, catalogItem, catalogSet } from '../../db/schema/catalog';
import { priceFetch, pricePoint } from '../../db/schema/pricing';
import { listEnabledGames } from '../../catalog/read';
import { entryProductLinks } from '../../pricing/link';
import { collectionValue } from '../../pricing/value';
import { createFolder } from '../commands';
import { createOwnProduct } from '../products';
import { insertEntry } from './store';
import { entryCounts, entrySets, listEntryRows, searchCatalogAndOwn, searchOwnEntries, ENTRY_PAGE_SIZE } from './list';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
const now = new Date('2026-10-22T12:00:00Z');

// Drei Karten mit Namen und Nummern für die Sortierung; nur die erste hat einen Marktpreis (5,00 € je Stück).
async function setup() {
  const c = await collectionDb(tmp(), cleanup);
  const item = c.item;
  c.db.insert(catalogItem).values([
    { ...item, id: 'card-b', number: '2', numberKey: '2', nameEn: 'Alpha Card', nameDe: 'Zebra', nameSearch: 'alpha card', slug: 'b' },
    { ...item, id: 'card-c', number: '10', numberKey: '10', nameEn: 'Beta Card', nameDe: null, nameSearch: 'beta card', slug: 'c' },
  ]).run();
  c.db.insert(priceFetch).values({ source: 'cardmarket', gameId: 'demo-game', day: '2026-10-22', attemptedAt: 'now', status: 'ok' }).run();
  c.db.insert(pricePoint).values({ source: 'cardmarket', externalId: '100', field: 'trend', currency: 'EUR', day: '2026-10-22', valueMinor: 500 }).run();
  const card = { quantity: 1, language: 'en', variant: 'plain', condition: 'NM' };
  return { ...c, card, list: (q: Partial<Parameters<typeof listEntryRows>[1]> = {}) => listEntryRows(c.a, { kind: 'card', ...q }, { now }) };
}

test('rows join catalog and own products, keep retired items and value each entry like collectionValue', async () => {
  const { a, db, item, card, list, retire } = await setup();
  const market = insertEntry(a, { ...card, itemId: item.id, quantity: 2, purchaseMinor: 300 });
  const gift = insertEntry(a, { ...card, itemId: 'card-b', purchaseMinor: 0 });
  const bought = insertEntry(a, { ...card, itemId: 'card-c', purchaseMinor: 1250 });
  retire();
  const own = await createOwnProduct(a, { gameId: 'demo-game', kind: 'sealed', name: 'Synthetische Box', category: 'booster', languages: ['en'] });
  const sealed = insertEntry(a, { ownProductId: own.ownProduct.id, quantity: 3, language: 'en', condition: 'sealed' });
  const page = await list({ sort: 'value' });
  expect(page).toMatchObject({ total: 3, page: 1, pages: 1, pageSize: ENTRY_PAGE_SIZE, sort: 'value' });
  // Wert absteigend: Kaufpreis-Ersatz 12,50 €, Markt 10,00 €, „kein Wert“ zuletzt; geschenkt bleibt Einstand 0 €.
  expect(page.rows.map(r => [r.id, r.basis, r.valueMinor, r.costMinor, r.differenceMinor])).toEqual([
    [bought.id, 'purchase', 1250, 1250, 0],
    [market.id, 'market', 1000, 600, 400],
    [gift.id, 'none', null, 0, null],
  ]);
  expect(page.rows[1]).toMatchObject({ retired: true, own: false, gameEnabled: true, gameName: { de: 'Demo', en: 'Demo' }, set: { code: 'demo-set' },
    number: 'TG29', name: { en: 'Demo Card', de: 'Überraschung' }, variant: 'plain', variantName: { de: 'Normal', en: 'Plain' },
    source: 'cardmarket', attribution: { de: 'Preisdaten: Cardmarket', en: 'Price data: Cardmarket' }, priceDay: '2026-10-22',
    languages: ['en', 'de'], variants: [{ id: 'plain', names: { de: 'Normal', en: 'Plain' } }] });
  const sealedPage = await listEntryRows(a, { kind: 'sealed' }, { now });
  expect(sealedPage.rows).toMatchObject([{ id: sealed.id, own: true, name: { en: 'Synthetische Box', de: null }, category: 'booster', variant: null, basis: 'none', costMinor: null, languages: ['en'], variants: [] }]);
  expect(db.select().from(catalogItem).where(eq(catalogItem.id, item.id)).get()?.status).toBe('retired');
});

test('entries of a switched-off game stay listed, greyed and without value, while the cost stays visible', async () => {
  const { a, db, item, card, list } = await setup();
  insertEntry(a, { ...card, itemId: item.id, purchaseMinor: 300 });
  db.update(catalogGame).set({ enabled: false }).where(eq(catalogGame.id, 'demo-game')).run();
  const page = await list();
  expect(page.rows).toMatchObject([{ gameEnabled: false, basis: 'none', valueMinor: null, costMinor: 300, differenceMinor: null, source: null, attribution: null }]);
  expect(listEnabledGames(db)).toEqual([]);
});

test('sorting by name, set and number, value and difference; ties by name', async () => {
  const { a, item, card, list } = await setup();
  const first = insertEntry(a, { ...card, itemId: item.id, purchaseMinor: 900 });
  const second = insertEntry(a, { ...card, itemId: 'card-b', purchaseMinor: 100 });
  const third = insertEntry(a, { ...card, itemId: 'card-c' });
  const ids = async (q: Parameters<typeof list>[0]) => (await list(q)).rows.map(r => r.id);
  expect(await ids({ sort: 'name', locale: 'en' })).toEqual([second.id, third.id, first.id]);
  expect(await ids({ sort: 'name', locale: 'de' })).toEqual([third.id, first.id, second.id]);
  expect(await ids({ sort: 'number' })).toEqual([second.id, third.id, first.id]);
  expect(await ids({ sort: 'value' })).toEqual([first.id, second.id, third.id]);
  expect(await ids({ sort: 'difference' })).toEqual([second.id, first.id, third.id]);
  // Unbekannte Sortierung fällt auf Wert zurück.
  expect((await list({ sort: 'evil' as never })).sort).toBe('value');
});

// Spec Set-Fortschritt A2: „nach Set“ gruppiert Karten je Set, neuestes Set zuerst (ohne Datum am Ende), im Set nach Nummer;
// der Bestandswert führt dazu Summen je Set.
test('sorting by set: newest set first, inside by number; the collection value sums each set', async () => {
  const { a, db, item, set, card, list } = await setup();
  db.insert(catalogSet).values({ ...set, id: 'set-new', code: 'NEW', slug: 'demo-game/NEW', nameEn: 'Newer Set', releaseDate: '2030-01-01' }).run();
  db.insert(catalogItem).values({ ...item, id: 'card-new', setId: 'set-new', number: '1', numberKey: '1', slug: 'new-1' }).run();
  const old = insertEntry(a, { ...card, itemId: item.id, purchaseMinor: 200 });
  const ten = insertEntry(a, { ...card, itemId: 'card-c' });
  const two = insertEntry(a, { ...card, itemId: 'card-b' });
  const fresh = insertEntry(a, { ...card, itemId: 'card-new' });
  const page = await list({ sort: 'set' });
  expect(page.sort).toBe('set');
  expect(page.rows.map(r => r.id)).toEqual([fresh.id, two.id, ten.id, old.id]);
  expect(page.rows[0].set).toMatchObject({ id: 'set-new', releaseDate: '2030-01-01' });
  const value = await collectionValue(a, { kind: 'card' }, { now });
  expect(value.bySet[set.id]).toMatchObject({ market: { cardmarket: { minor: 500, pieces: 1 } }, cost: { minor: 200, pieces: 1, unknownPieces: 2 }, withoutValue: { pieces: 2 } });
  expect(value.bySet['set-new']).toMatchObject({ market: {}, withoutValue: { pieces: 1 } });
});

test('fifty rows per page, page clamped; filters by kind, game and folder including no folder', async () => {
  const { a, item, card, list } = await setup();
  const folder = await createFolder(a, 'Synthetic');
  for (let n = 0; n < 120; n++) insertEntry(a, { ...card, itemId: item.id, quantity: 1 + n, folderId: n < 5 ? folder.id : null });
  const third = await list({ page: 3, sort: 'value' });
  expect(third).toMatchObject({ total: 120, pages: 3, page: 3 });
  expect(third.rows).toHaveLength(20);
  expect(third.rows[0].quantity).toBe(20);
  expect((await list({ page: 99 })).page).toBe(3);
  expect((await list({ page: -1 })).page).toBe(1);
  expect((await list({ folderId: folder.id })).total).toBe(5);
  expect((await list({ folderId: null })).total).toBe(115);
  expect((await list({ gameId: 'other-game' })).total).toBe(0);
  expect((await listEntryRows(a, { kind: 'sealed' }, { now })).total).toBe(0);
  expect(await entryCounts(a)).toEqual({ total: 120, byFolder: { [folder.id]: 5, '': 115 }, archived: { opened: 0, sold: 0 } });
});

test('product links for many entries at once, unknown ids left out', async () => {
  const { a, item, card } = await setup();
  const one = insertEntry(a, { ...card, itemId: item.id, condition: 'EX' });
  const links = await entryProductLinks(a, [one.id, 'missing']);
  expect(Object.keys(links)).toEqual([one.id]);
  expect(links[one.id]).toMatch(/^https:\/\/www\.cardmarket\.com\//);
});

test('search returns catalog objects and only the caller’s private products, marked as own', async () => {
  const { a, b, db } = await setup();
  await createOwnProduct(a, { gameId: 'demo-game', kind: 'sealed', name: 'Demo Mini-Tin', category: 'tin', languages: ['en'] });
  await createOwnProduct(b, { gameId: 'demo-game', kind: 'sealed', name: 'Demo Fremd-Box', category: 'booster', languages: ['en'] });
  const hits = await searchCatalogAndOwn(a, { gameId: 'demo-game', query: 'demo', kind: 'sealed' });
  expect(hits.map(h => [h.name.en, h.own])).toEqual([['Demo Card', false], ['Demo Mini-Tin', true]]);
  expect(await searchCatalogAndOwn(a, { gameId: 'demo-game', query: '%', kind: 'sealed' })).toEqual([]);
  expect(await searchCatalogAndOwn(a, { gameId: 'demo-game', query: '  ', kind: 'sealed' })).toEqual([]);
  expect(listEnabledGames(db)).toEqual([{ id: 'demo-game', kind: 'full', names: { de: 'Demo', en: 'Demo' } }]);
});

test('own search matches all words in name, set code and number, only in switched-on games and only the caller’s entries', async () => {
  const { a, b, db, card, set } = await setup();
  insertEntry(a, { ...card, itemId: 'card-b' });
  insertEntry(a, { ...card, itemId: 'card-c' });
  insertEntry(b, { ...card, itemId: 'card-b' });
  const own = await createOwnProduct(a, { gameId: 'demo-game', kind: 'sealed', name: 'Kellerkiste', category: 'booster', languages: ['en'] });
  insertEntry(a, { ownProductId: own.ownProduct.id, quantity: 2, language: 'en', condition: 'sealed' });
  expect((await searchOwnEntries(a, 'alpha')).map(h => h.name.en)).toEqual(['Alpha Card']);
  expect((await searchOwnEntries(a, 'zebra')).map(h => h.name.en)).toEqual(['Alpha Card']);
  expect((await searchOwnEntries(a, `${set.code} 10`)).map(h => h.name.en)).toEqual(['Beta Card']);
  expect(await searchOwnEntries(a, 'kellerkiste')).toMatchObject([{ kind: 'sealed', own: true, quantity: 2 }]);
  expect(await searchOwnEntries(a, '  ')).toEqual([]);
  expect(await searchOwnEntries(b, 'kellerkiste')).toEqual([]);
  db.update(catalogGame).set({ enabled: false }).run();
  expect(await searchOwnEntries(a, 'card')).toEqual([]);
});

// Spec Grading §3: Filter „Nur gegradet“ in SQL, über Seiten und Ansichten; das Merkmal steht an der Zeile.
test('rows carry the grade; the filter only keeps graded entries, also in the archive and across pages', async () => {
  const { a, item, card, list } = await setup();
  const raw = insertEntry(a, { ...card, itemId: item.id });
  const psa = insertEntry(a, { ...card, itemId: item.id, gradeCompany: 'PSA', gradeLabel: '10', gradeCert: 'c-1' });
  const sold = insertEntry(a, { ...card, itemId: item.id, gradeCompany: 'BGS', gradeLabel: '9.5', status: 'sold', statusAt: '2026-10-01' });
  const page = await list();
  expect(page.rows.find(r => r.id === raw.id)!.grade).toBeNull();
  expect(page.rows.find(r => r.id === psa.id)!.grade).toEqual({ company: 'PSA', label: '10', cert: 'c-1' });
  const only = await list({ graded: true });
  expect(only).toMatchObject({ total: 1, rows: [{ id: psa.id }] });
  expect((await list({ graded: true, archive: true })).rows.map(r => r.id)).toEqual([sold.id]);
  expect((await list({ archive: true })).rows.map(r => r.grade)).toEqual([{ company: 'BGS', label: '9.5', cert: null }]);
  // Auch mit mehr Rohkarten, als auf eine Seite passen, zählen nur gegradete.
  for (let i = 0; i < ENTRY_PAGE_SIZE; i++) insertEntry(a, { ...card, itemId: item.id, note: `raw-${i}` });
  expect((await list({ graded: true })).total).toBe(1);
});

// Set-Filter im Bestand (Spec Karten §1): nur Sets mit eigenen Posten zur Auswahl, Filter in SQL; der Wert bleibt die Gesamtsumme.
test('set filter: only sets with own entries to choose from, newest first; the filter narrows the rows and pages', async () => {
  const { a, b, db, item, set, card, list } = await setup();
  db.insert(catalogSet).values({ ...set, id: 'set-new', code: 'NEW', slug: 'demo-game/NEW', nameEn: 'Newer Set', nameDe: 'Neueres Set', releaseDate: '2030-01-01' }).run();
  db.insert(catalogSet).values({ ...set, id: 'set-empty', code: 'EMPTY', slug: 'demo-game/EMPTY', nameEn: 'Nobody Set', releaseDate: '2031-01-01' }).run();
  db.insert(catalogItem).values({ ...item, id: 'card-new', setId: 'set-new', number: '1', numberKey: '1', slug: 'new-1' }).run();
  db.insert(catalogItem).values({ ...item, id: 'card-empty', setId: 'set-empty', number: '1', numberKey: '1', slug: 'empty-1' }).run();
  for (let n = 0; n < 55; n++) insertEntry(a, { ...card, itemId: item.id });
  const fresh = insertEntry(a, { ...card, itemId: 'card-new' });
  insertEntry(b, { ...card, itemId: 'card-empty' });
  expect(await entrySets(a, { kind: 'card' })).toEqual([
    { id: 'set-new', code: 'NEW', nameEn: 'Newer Set', nameDe: 'Neueres Set' }, { id: set.id, code: set.code, nameEn: set.nameEn, nameDe: set.nameDe }]);
  expect(await entrySets(a, { kind: 'sealed' })).toEqual([]);
  expect(await entrySets(a, { kind: 'card', gameId: 'other-game' })).toEqual([]);
  const narrowed = await list({ setId: 'set-new' });
  expect(narrowed).toMatchObject({ total: 1, pages: 1 }); expect(narrowed.rows.map(r => r.id)).toEqual([fresh.id]);
  expect(await list({ setId: set.id, page: 2 })).toMatchObject({ total: 55, pages: 2, page: 2 });
  expect((await list({ setId: 'set-empty' })).total).toBe(0);
  expect((await list({})).total).toBe(56);
});

test('list supplies the same complete value summary for its header even when the visible rows are filtered', async () => {
  const d = await setup();
  insertEntry(d.a, { ...d.card, itemId: d.item.id, quantity: 2 });
  insertEntry(d.a, { ...d.card, itemId: 'card-b', purchaseMinor: 250 });
  const expected = await collectionValue(d.a, { kind: 'card' }, { now });
  const page = await d.list({ entryId: 'missing', setId: 'missing', graded: true });
  expect(page.rows).toEqual([]);
  expect(page).toHaveProperty('value', expected);
});
