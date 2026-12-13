import { afterEach, expect, test, vi } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { BIG, browseDb } from '../../../../tests/helpers/catalog-browse';
import { useCleanup, useTmpDir } from '../../../../tests/helpers/tmp';
import { fullModule } from '../../../../tests/contract/fixtures/ok-full';
import { writeTestPrices } from '../../../../tests/helpers/price-file';
import { catalogGame, catalogItem, catalogPackageState, catalogPriceKey, catalogSet, catalogSetAlias } from '../../db/schema/catalog';
import { setAccountCurrenciesSync } from '../../pricing/currency';
import { setPriceProfileSync } from '../../pricing/visibility';
import { setSourceEnabled } from '../../settings';
import { catalogCardRarities, catalogCards, catalogCardSets, catalogGameCards, catalogGames, catalogProductSets, catalogProducts, catalogProductCategories, catalogSetStats, catalogSets, DEFAULT_DIR, resolveCatalogSet } from './browse';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());

test('cards page in SQL by 50, without retired and alias source objects, counted after the filter', async () => {
  const d = await browseDb(tmp(), cleanup);
  const first = catalogCards(d.a, { gameId: 'demo-game', setId: d.set.id });
  expect(first).toMatchObject({ total: BIG - 1, pages: 3, page: 1, pageSize: 50 });
  expect(first.rows.map(r => r.number).slice(0, 3)).toEqual(['1', '2', '3']);
  expect(first.set).toEqual({ cards: BIG - 1, owned: 0, partial: false });
  const last = catalogCards(d.a, { gameId: 'demo-game', setId: d.set.id, page: 99 });
  expect(last.page).toBe(3); expect(last.rows).toHaveLength(19); expect(last.rows.some(r => r.number === '999' || r.number === String(BIG))).toBe(false);
  for (let n = 1; n <= 60; n++) d.own('a', d.byNumber(n).id, n === 1 ? 3 : 1);
  d.own('a', d.byNumber(1).id, 2, 'plain');
  const missing = catalogCards(d.a, { gameId: 'demo-game', setId: d.set.id, filter: 'missing', page: 2 });
  expect(missing).toMatchObject({ total: 59, page: 2 }); expect(missing.rows).toHaveLength(9);
  expect(missing.rows.every(r => r.owned === 0)).toBe(true); expect(missing.rows[0].number).toBe('111');
  const owned = catalogCards(d.a, { gameId: 'demo-game', setId: d.set.id, filter: 'owned' });
  expect(owned.total).toBe(60); expect(owned.rows[0]).toMatchObject({ number: '1', owned: 5 });
  expect(owned.set).toEqual({ cards: BIG - 1, owned: 60, partial: false });
});

test('card sort: natural numbers or display name, then ID; q is literal text in both names', async () => {
  const d = await browseDb(tmp(), cleanup);
  const byNumber = catalogCards(d.a, { gameId: 'demo-game', setId: d.set.id, page: 1 }).rows.map(r => r.number);
  expect(byNumber.slice(8, 12)).toEqual(['9', '10', '11', '12']);
  const byName = catalogCards(d.a, { gameId: 'demo-game', setId: d.set.id, sort: 'name', locale: 'en' }).rows;
  expect(byName.slice(0, 3).map(r => r.nameEn)).toEqual(['Synthetic A 1', 'Synthetic A 105', 'Synthetic A 27']);
  expect(catalogCards(d.a, { gameId: 'demo-game', setId: d.set.id, q: 'synthetisch 11' }).rows.map(r => r.number)).toEqual(['110', '112', '114', '116', '118']);
  expect(catalogCards(d.a, { gameId: 'demo-game', setId: d.set.id, q: '%' }).total).toBe(0);
  expect(catalogCards(d.a, { gameId: 'demo-game', setId: d.set.id, q: '_' }).total).toBe(0);
});

test('partial import, newest set first, set filter by name, code or year', async () => {
  const d = await browseDb(tmp(), cleanup);
  const sets = catalogSets(d.a, { gameId: 'demo-game' });
  expect(sets.rows.map(s => s.code)).toEqual(['NEW', 'demo-set']);
  expect(sets.rows[0]).toMatchObject({ cards: 2, owned: 0, partial: true });
  expect(sets.rows[1]).toMatchObject({ cards: BIG - 1, partial: false });
  expect(catalogSets(d.a, { gameId: 'demo-game', q: '2022' }).rows.map(s => s.code)).toEqual(['NEW']);
  expect(catalogSets(d.a, { gameId: 'demo-game', q: 'neueres' }).rows.map(s => s.code)).toEqual(['NEW']);
  expect(catalogSets(d.a, { gameId: 'demo-game', q: 'DEMO-SET' }).rows.map(s => s.code)).toEqual(['demo-set']);
});

test('set addresses resolve through aliases; wrong game, disabled game, unknown ID, cycle and overlength yield null', async () => {
  const d = await browseDb(tmp(), cleanup);
  expect(resolveCatalogSet(d.a, 'demo-game', d.set.id)).toMatchObject({ set: { id: d.set.id }, canonical: `${d.set.id}-demo-set`, redirect: false });
  expect(resolveCatalogSet(d.a, 'demo-game', `${d.set.id}-demo-set`)?.redirect).toBe(false);
  expect(resolveCatalogSet(d.a, 'demo-game', `${d.set.id}-old-name-with-dashes`)?.redirect).toBe(true);
  const old = 'l_01K80000000000000000000001';
  d.db.insert(catalogSetAlias).values({ oldId: old, newId: d.set.id, reason: 'synthetic', createdAt: 'now' }).run();
  expect(resolveCatalogSet(d.a, 'demo-game', old)).toMatchObject({ set: { id: d.set.id }, redirect: true });
  expect(resolveCatalogSet(d.a, 'other-game', d.set.id)).toBeNull();
  expect(resolveCatalogSet(d.a, 'demo-game', 'nonsense')).toBeNull();
  expect(resolveCatalogSet(d.a, 'demo-game', 'l_01K80000000000000000000009')).toBeNull();
  const cycle = ['l_01K80000000000000000000002', 'l_01K80000000000000000000003'];
  d.db.$client.pragma('foreign_keys = OFF');
  d.db.insert(catalogSetAlias).values([{ oldId: cycle[0], newId: cycle[1], reason: 's', createdAt: 'now' }, { oldId: cycle[1], newId: cycle[0], reason: 's', createdAt: 'now' }]).run();
  const chain = Array.from({ length: 7 }, (_, i) => `l_01K8000000000000000000010${i}`);
  d.db.insert(catalogSetAlias).values(chain.slice(0, -1).map((oldId, i) => ({ oldId, newId: i === 5 ? d.set.id : chain[i + 1], reason: 's', createdAt: 'now' }))).run();
  expect(resolveCatalogSet(d.a, 'demo-game', cycle[0])).toBeNull();
  expect(resolveCatalogSet(d.a, 'demo-game', chain[0])).toBeNull();
  d.db.delete(catalogSetAlias).where(eq(catalogSetAlias.oldId, old)).run();
  d.disable();
  expect(resolveCatalogSet(d.a, 'demo-game', d.set.id)).toBeNull();
  expect(catalogCards(d.a, { gameId: 'demo-game', setId: d.set.id }).total).toBe(0);
  expect(catalogGames(d.a)).toEqual([]);
});

test('products: catalog only, unknown dates last, categories with own progress; games count sets, products and own cards', async () => {
  const d = await browseDb(tmp(), cleanup);
  const products = catalogProducts(d.a, { gameId: 'demo-game' });
  expect(products.rows.map(r => r.nameEn)).toEqual(['Synthetic Box 3', 'Synthetic Box 1', 'Synthetic Box 2']);
  expect(products.rows[2].releaseDate).toBeNull();
  d.own('a', products.rows[1].id, 2, null);
  const after = catalogProducts(d.a, { gameId: 'demo-game', filter: 'owned' });
  expect(after.rows).toMatchObject([{ nameEn: 'Synthetic Box 1', owned: 2 }]);
  expect(after.categories).toEqual([{ category: 'booster', total: 1, owned: 0 }, { category: 'box_collection', total: 2, owned: 1 }]);
  expect(catalogProducts(d.a, { gameId: 'demo-game', sort: 'name', filter: 'missing' }).rows.map(r => r.nameEn)).toEqual(['Synthetic Box 2', 'Synthetic Box 3']);
  d.own('a', d.byNumber(2).id);
  expect(catalogGames(d.a)).toEqual([{ id: 'demo-game', kind: 'full', names: { de: 'Demo', en: 'Demo' }, sets: 2, products: 3, cards: { total: BIG - 1 + 2, owned: 1 }, ownedProducts: 1 }]);
});

test('a set from a package counts as partial only while the package is being imported', async () => {
  const d = await browseDb(tmp(), cleanup);
  const id = '01K80000000000000000000042';
  d.db.update(catalogSet).set({ id }).where(eq(catalogSet.id, d.newer.id)).run();
  expect(catalogSets(d.a, { gameId: 'demo-game' }).rows[0]).toMatchObject({ id, partial: false });
  d.db.insert(catalogPackageState).values({ gameId: 'demo-game', format: 'catalog/v1', version: '20261023.1', status: 'importing', startedAt: 'now' }).run();
  expect(catalogSets(d.a, { gameId: 'demo-game' }).rows[0]).toMatchObject({ id, partial: true });
  expect(catalogCards(d.a, { gameId: 'demo-game', setId: id }).set.partial).toBe(true);
});

test('the set filter folds case and accents in SQL, also for capital umlauts', async () => {
  const d = await browseDb(tmp(), cleanup);
  d.db.update(catalogSet).set({ nameDe: 'Überraschungsset' }).where(eq(catalogSet.id, d.newer.id)).run();
  for (const q of ['Überraschungsset', 'überraschungsset', 'uberraschungsset', 'ÜBERRASCHUNG']) expect(catalogSets(d.a, { gameId: 'demo-game', q }).rows.map(s => s.code), q).toEqual(['NEW']);
  expect(catalogSets(d.a, { gameId: 'demo-game', q: 'Überraschungsset' }).total).toBe(1);
});

// Karten als eigener Weg (Spec Karten §1): alle Karten eines Spiels über alle Sets, mit Set an jeder Zeile.
test('game cards: every set, newest set first then number, set on each row; filter by set, name or number; pages in SQL', async () => {
  const d = await browseDb(tmp(), cleanup);
  const all = catalogGameCards(d.a, { gameId: 'demo-game' });
  expect(all).toMatchObject({ total: BIG - 1 + 2, pages: 3, page: 1, pageSize: 50 });
  expect(all.rows.slice(0, 4).map(r => [r.set.code, r.number])).toEqual([['NEW', 'N1'], ['NEW', 'N2'], ['demo-set', '1'], ['demo-set', '2']]);
  expect(all.rows[0].set).toEqual({ id: d.newer.id, code: 'NEW', nameEn: 'Newer Set', nameDe: 'Neueres Set' });
  expect(catalogGameCards(d.a, { gameId: 'demo-game', page: 3 }).rows.at(-1)?.number).toBe(String(BIG - 1));
  const inSet = catalogGameCards(d.a, { gameId: 'demo-game', setId: d.newer.id });
  expect(inSet.total).toBe(2); expect(inSet.rows.map(r => r.number)).toEqual(['N1', 'N2']);
  // „17“ trifft die Nummer 17 und den Namen „… 117“; „n2“ nur die Nummer N2 (der Name der neuen Karten enthält sie nicht).
  expect(catalogGameCards(d.a, { gameId: 'demo-game', q: '17' }).rows.map(r => r.number)).toEqual(['17', '117']);
  expect(catalogGameCards(d.a, { gameId: 'demo-game', q: 'n2' }).rows.map(r => r.number)).toEqual(['N2']);
  expect(catalogGameCards(d.a, { gameId: 'demo-game', q: 'synthetisch 11' }).rows.map(r => r.number)).toEqual(['110', '112', '114', '116', '118']);
  expect(catalogGameCards(d.a, { gameId: 'demo-game', q: '%' }).total).toBe(0);
  const byName = catalogGameCards(d.a, { gameId: 'demo-game', sort: 'name', locale: 'en' }).rows;
  expect(byName.slice(0, 4).map(r => [r.nameEn, r.set.code])).toEqual([['Demo Card', 'NEW'], ['Demo Card', 'NEW'], ['Synthetic A 1', 'demo-set'], ['Synthetic A 105', 'demo-set']]);
  d.own('a', d.byNumber(3).id, 2); d.own('b', d.byNumber(4).id);
  expect(catalogGameCards(d.a, { gameId: 'demo-game', filter: 'owned' }).rows).toMatchObject([{ number: '3', owned: 2 }]);
  expect(catalogGameCards(d.a, { gameId: 'demo-game', filter: 'missing' }).total).toBe(BIG - 1 + 2 - 1);
  // Leeres Ergebnis, fremdes oder unbekanntes Set, ausgeschaltetes Spiel.
  expect(catalogGameCards(d.a, { gameId: 'demo-game', setId: 'l_01K80000000000000000000009' })).toMatchObject({ total: 0, rows: [], page: 1, pages: 1 });
  expect(catalogGameCards(d.a, { gameId: 'demo-game', q: 'nichts davon' }).total).toBe(0);
  expect(catalogCardSets(d.a, 'demo-game').map(s => s.code)).toEqual(['NEW', 'demo-set']);
  d.disable();
  expect(catalogGameCards(d.a, { gameId: 'demo-game' }).total).toBe(0);
  expect(catalogCardSets(d.a, 'demo-game')).toEqual([]);
});

// Katalog-Filter (Spec Katalog-Filter §2): Seltenheit bei Karten, Produktart und Set bei Produkten, in SQL vor der Seitenauswahl.
type Browse = Awaited<ReturnType<typeof browseDb>>;
const rarities = (d: Browse, map: Record<number, string>) => {
  d.db.update(catalogItem).set({ rarity: null }).run();
  for (const [n, rarity] of Object.entries(map)) d.db.update(catalogItem).set({ rarity }).where(eq(catalogItem.id, d.byNumber(Number(n)).id)).run();
};
const product = (d: Browse, n: number) => d.products.find(p => p.nameEn === `Synthetic Box ${n}`)!.id;

test('game cards filter by rarity, also together with set, „owned“ and search; the total follows the filter', async () => {
  const d = await browseDb(tmp(), cleanup);
  rarities(d, { 1: 'Rare', 2: 'Rare', 3: 'Common', 17: 'Rare' });
  const rare = catalogGameCards(d.a, { gameId: 'demo-game', rarity: 'Rare' });
  expect(rare.total).toBe(3); expect(rare.rows.map(r => r.number)).toEqual(['1', '2', '17']);
  const newCard = d.db.select().from(catalogItem).where(eq(catalogItem.setId, d.newer.id)).all()[0];
  d.db.update(catalogItem).set({ rarity: 'Rare' }).where(eq(catalogItem.id, newCard.id)).run();
  expect(catalogGameCards(d.a, { gameId: 'demo-game', rarity: 'Rare' }).total).toBe(4);
  expect(catalogGameCards(d.a, { gameId: 'demo-game', rarity: 'Rare', setId: d.newer.id }).rows.map(r => r.id)).toEqual([newCard.id]);
  d.own('a', d.byNumber(2).id);
  expect(catalogGameCards(d.a, { gameId: 'demo-game', rarity: 'Rare', filter: 'owned' }).rows.map(r => r.number)).toEqual(['2']);
  expect(catalogGameCards(d.a, { gameId: 'demo-game', rarity: 'Rare', q: '17' }).rows.map(r => r.number)).toEqual(['17']);
  expect(catalogGameCards(d.a, { gameId: 'demo-game', sort: 'name', rarity: 'Common', locale: 'en' }).total).toBe(1);
  expect(catalogGameCards(d.a, { gameId: 'demo-game', rarity: 'Unbekannt' }).total).toBe(0);
});

test('a rarity with special characters or over 100 characters matches exactly that value', async () => {
  const d = await browseDb(tmp(), cleanup);
  const long = `Rare ${'x'.repeat(145)}`;
  rarities(d, { 1: 'Rare', 2: 'Rare Holo & Co. 100%', 3: long, 4: `${long}y` });
  expect(catalogGameCards(d.a, { gameId: 'demo-game', rarity: 'Rare Holo & Co. 100%' }).rows.map(r => r.number)).toEqual(['2']);
  expect(catalogGameCards(d.a, { gameId: 'demo-game', rarity: 'Rare' }).rows.map(r => r.number)).toEqual(['1']);
  expect(catalogGameCards(d.a, { gameId: 'demo-game', rarity: long }).rows.map(r => r.number)).toEqual(['3']);
  expect(catalogCardRarities(d.a, 'demo-game')).toContain(long);
});

test('rarity choices: distinct, sorted without case, only of the set, only of visible cards, empty for a disabled game', async () => {
  const d = await browseDb(tmp(), cleanup);
  rarities(d, { 1: 'beta', 2: 'Alpha', 3: 'Alpha', 4: 'Gamma', 5: '' });
  // Nur stillgelegte Karte bzw. Alias-Quellobjekt tragen diese Werte: sie kommen in keiner Auswahl vor.
  d.db.update(catalogItem).set({ rarity: 'Retired Only' }).where(eq(catalogItem.id, d.byNumber(BIG).id)).run();
  d.db.update(catalogItem).set({ rarity: 'Alias Only' }).where(eq(catalogItem.id, 'alias-source')).run();
  expect(catalogCardRarities(d.a, 'demo-game')).toEqual(['Alpha', 'beta', 'Gamma']);
  d.db.update(catalogItem).set({ rarity: 'Set Only' }).where(eq(catalogItem.setId, d.newer.id)).run();
  expect(catalogCardRarities(d.a, 'demo-game', d.newer.id)).toEqual(['Set Only']);
  expect(catalogCardRarities(d.a, 'demo-game', d.set.id)).toEqual(['Alpha', 'beta', 'Gamma']);
  d.disable();
  expect(catalogCardRarities(d.a, 'demo-game')).toEqual([]);
});

test('products filter by set, without set and by category; an unknown category does nothing; the category tiles stay those of the whole game', async () => {
  const d = await browseDb(tmp(), cleanup);
  d.db.update(catalogItem).set({ setId: d.set.id }).where(eq(catalogItem.id, product(d, 1))).run();
  d.db.update(catalogItem).set({ category: 'tin' }).where(eq(catalogItem.id, product(d, 2))).run();
  const names = (q: Partial<Parameters<typeof catalogProducts>[1]>) => catalogProducts(d.a, { gameId: 'demo-game', sort: 'name', ...q }).rows.map(r => r.nameEn);
  expect(names({ setId: d.set.id })).toEqual(['Synthetic Box 1']);
  expect(names({ setId: null })).toEqual(['Synthetic Box 2', 'Synthetic Box 3']);
  expect(names({})).toEqual(['Synthetic Box 1', 'Synthetic Box 2', 'Synthetic Box 3']);
  expect(names({ category: 'tin' })).toEqual(['Synthetic Box 2']);
  expect(names({ category: 'tin', setId: d.set.id })).toEqual([]);
  expect(names({ category: 'kein-wert' })).toEqual(['Synthetic Box 1', 'Synthetic Box 2', 'Synthetic Box 3']);
  const whole = [{ category: 'booster', total: 1, owned: 0 }, { category: 'box_collection', total: 1, owned: 0 }, { category: 'tin', total: 1, owned: 0 }];
  expect(catalogProducts(d.a, { gameId: 'demo-game' }).categories).toEqual(whole);
  const filtered = catalogProducts(d.a, { gameId: 'demo-game', category: 'tin', setId: null });
  expect(filtered.total).toBe(1); expect(filtered.categories).toEqual(whole);
});

test('product sets: only sets with visible products, no replaced sets; withoutSet exactly when a visible product has none', async () => {
  const d = await browseDb(tmp(), cleanup);
  // Ohne Sets im Spiel: keine Auswahl, alle drei Produkte zählen als „ohne Set“.
  expect(catalogProductSets(d.a, 'demo-game')).toEqual({ sets: [], withoutSet: true });
  d.db.update(catalogItem).set({ setId: d.set.id }).where(inArray(catalogItem.id, [product(d, 1), product(d, 2)])).run();
  d.db.update(catalogItem).set({ setId: d.newer.id, status: 'retired' }).where(eq(catalogItem.id, product(d, 3))).run();
  // Nur ein stillgelegtes Produkt liegt in NEW und nur stillgelegtes ist ohne Set übrig: beide zählen nicht.
  expect(catalogProductSets(d.a, 'demo-game')).toEqual({ sets: [{ id: d.set.id, code: 'demo-set', nameEn: d.set.nameEn, nameDe: d.set.nameDe }], withoutSet: false });
  d.db.update(catalogItem).set({ setId: null, status: 'active' }).where(eq(catalogItem.id, product(d, 3))).run();
  expect(catalogProductSets(d.a, 'demo-game').withoutSet).toBe(true);
  d.db.update(catalogItem).set({ setId: d.newer.id }).where(eq(catalogItem.id, product(d, 3))).run();
  expect(catalogProductSets(d.a, 'demo-game').sets.map(s => s.code)).toEqual(['NEW', 'demo-set']);
  d.db.insert(catalogSetAlias).values({ oldId: d.newer.id, newId: d.set.id, reason: 'synthetic', createdAt: 'now' }).run();
  expect(catalogProductSets(d.a, 'demo-game').sets.map(s => s.code)).toEqual(['demo-set']);
  d.disable();
  expect(catalogProductSets(d.a, 'demo-game')).toEqual({ sets: [], withoutSet: false });
});


test('a game page counts only that game, with the same own progress as the overview', async () => {
  const d = await browseDb(tmp(), cleanup);
  d.db.insert(catalogGame).values({ id: 'pokemon', kind: 'full', enabled: true, updatedAt: 'now' }).onConflictDoUpdate({ target: catalogGame.id, set: { enabled: true } }).run();
  d.own('a', d.byNumber(2).id, 3);
  d.own('a', d.byNumber(2).id, 2, 'plain');
  const all = catalogGames(d.a);
  expect(all).toHaveLength(2);
  expect(catalogGames(d.a, 'demo-game')).toEqual(all.filter(g => g.id === 'demo-game'));
  expect(catalogGames(d.a, 'pokemon')).toEqual(all.filter(g => g.id === 'pokemon'));
  expect(catalogGames(d.b, 'demo-game')[0].cards.owned).toBe(0);
  expect(catalogGames(d.a, 'unknown')).toEqual([]);
  d.disable();
  expect(catalogGames(d.a, 'demo-game')).toEqual([]);
});

// Katalog sortieren nach Wert und in beiden Richtungen (Spec TCG-27 §2). Sammler: aktuelle Preise gelten ohne Besitz.
type Priced = { itemId: string; minor: number; variant?: string; source?: 'cardmarket' | 'tcgcsv' };
function price(d: Browse, rows: Priced[]) {
  setPriceProfileSync(d.db, 'collector');
  const field = (r: Priced) => (r.source === 'tcgcsv' ? 'marketPrice' : r.variant === 'reverse' ? 'trend-holo' : 'trend');
  const externalId = (r: Priced) => `${r.itemId}-${r.variant ?? 'plain'}-${r.source ?? 'cardmarket'}`;
  d.db.insert(catalogPriceKey).values(rows.map(r => ({ itemId: r.itemId, variant: r.variant ?? 'plain', source: r.source ?? 'cardmarket', externalId: externalId(r), field: field(r) }))).run();
  writeTestPrices(d.db, 'demo-game', rows.map(r => ({ source: r.source ?? 'cardmarket', externalId: externalId(r), field: field(r), minor: r.minor, currency: r.source === 'tcgcsv' ? 'USD' : 'EUR' })));
}
const everyPage = <T>(read: (page: number) => { rows: T[]; pages: number }): T[] => {
  const first = read(1); const out = [...first.rows];
  for (let page = 2; page <= first.pages; page++) out.push(...read(page).rows);
  return out;
};

test('default directions: number, name and set ascending, date and value highest first', () => {
  expect(DEFAULT_DIR).toEqual({ number: 'asc', name: 'asc', set: 'asc', date: 'desc', value: 'desc' });
});

test('cards by value: highest first or lowest first over every page, without a price last in both directions, ties by number', async () => {
  const d = await browseDb(tmp(), cleanup);
  // 70 Karten mit Preis, viele gleich (sieben Stufen); 49 ohne Preis.
  const minor = (n: number) => (n % 7) * 100 + 100;
  price(d, Array.from({ length: 70 }, (_, i) => ({ itemId: d.byNumber(i + 1).id, minor: minor(i + 1) })));
  const unpriced = Array.from({ length: 49 }, (_, i) => String(i + 71));
  const pricedBy = (dir: 1 | -1) => Array.from({ length: 70 }, (_, i) => i + 1).sort((a, b) => dir * (minor(a) - minor(b)) || a - b).map(String);
  const numbers = (dir?: 'asc' | 'desc') => everyPage(page => catalogCards(d.a, { gameId: 'demo-game', setId: d.set.id, sort: 'value', dir, page })).map(r => r.number);
  expect(numbers()).toEqual([...pricedBy(-1), ...unpriced]);
  expect(numbers('desc')).toEqual([...pricedBy(-1), ...unpriced]);
  expect(numbers('asc')).toEqual([...pricedBy(1), ...unpriced]);
  expect(catalogCards(d.a, { gameId: 'demo-game', setId: d.set.id, sort: 'value' })).toMatchObject({ total: BIG - 1, pages: 3, page: 1 });
  // Zusammen mit Filter, Suche und Master-Set: nur die Treffer, in derselben Ordnung.
  d.own('a', d.byNumber(3).id); d.own('a', d.byNumber(4).id); d.own('a', d.byNumber(90).id);
  expect(catalogCards(d.a, { gameId: 'demo-game', setId: d.set.id, sort: 'value', filter: 'owned' }).rows.map(r => r.number)).toEqual(['4', '3', '90']);
  expect(catalogCards(d.a, { gameId: 'demo-game', setId: d.set.id, sort: 'value', dir: 'asc', filter: 'missing', master: true }).total).toBe(BIG - 1 - 3);
  expect(catalogCards(d.a, { gameId: 'demo-game', setId: d.set.id, sort: 'value', q: 'synthetisch 11' }).rows.map(r => r.number)).toEqual(['110', '112', '114', '116', '118']);
  expect(catalogCards(d.a, { gameId: 'demo-game', setId: d.set.id, sort: 'value', q: 'synthetisch 1', dir: 'asc' }).rows.slice(0, 6).map(r => r.number)).toEqual(['14', '16', '10', '18', '12', '100']);
});

test('game cards and products by value: over every set, with set, rarity and category filter; ties by the standard order', async () => {
  const d = await browseDb(tmp(), cleanup);
  const n2 = d.db.select().from(catalogItem).where(eq(catalogItem.number, 'N2')).get()!;
  price(d, [{ itemId: d.byNumber(9).id, minor: 1000 }, { itemId: d.byNumber(5).id, minor: 300 }, { itemId: n2.id, minor: 300 }, { itemId: d.byNumber(7).id, minor: 50, variant: 'reverse' },
    { itemId: product(d, 1), minor: 2000, variant: '' }, { itemId: product(d, 3), minor: 500, variant: '' }]);
  const all = catalogGameCards(d.a, { gameId: 'demo-game', sort: 'value' });
  expect(all.total).toBe(BIG - 1 + 2);
  // Gleichstand 300: neuestes Set zuerst wie in der Standardsortierung, also N2 vor 5; ohne Preis danach in Set und Nummer.
  expect(all.rows.slice(0, 7).map(r => r.number)).toEqual(['9', 'N2', '5', '7', 'N1', '1', '2']);
  expect(catalogGameCards(d.a, { gameId: 'demo-game', sort: 'value', dir: 'asc' }).rows.slice(0, 6).map(r => r.number)).toEqual(['7', 'N2', '5', '9', 'N1', '1']);
  const ids = everyPage(page => catalogGameCards(d.a, { gameId: 'demo-game', sort: 'value', dir: 'asc', page })).map(r => r.id);
  expect(ids).toHaveLength(BIG - 1 + 2); expect(new Set(ids).size).toBe(BIG - 1 + 2);
  expect(catalogGameCards(d.a, { gameId: 'demo-game', sort: 'value', setId: d.set.id }).rows.slice(0, 3).map(r => r.number)).toEqual(['9', '5', '7']);
  rarities(d, { 9: 'Rare', 5: 'Rare', 2: 'Rare' });
  expect(catalogGameCards(d.a, { gameId: 'demo-game', sort: 'value', rarity: 'Rare' }).rows.map(r => r.number)).toEqual(['9', '5', '2']);
  expect(catalogGameCards(d.a, { gameId: 'demo-game', sort: 'value', q: '9' }).rows.slice(0, 3).map(r => r.number)).toEqual(['9', '19', '29']);
  // Produkte: Box 2 ohne Preis bleibt in beiden Richtungen am Ende.
  const names = (q: Partial<Parameters<typeof catalogProducts>[1]>) => catalogProducts(d.a, { gameId: 'demo-game', sort: 'value', ...q }).rows.map(r => r.nameEn);
  expect(names({})).toEqual(['Synthetic Box 1', 'Synthetic Box 3', 'Synthetic Box 2']);
  expect(names({ dir: 'asc' })).toEqual(['Synthetic Box 3', 'Synthetic Box 1', 'Synthetic Box 2']);
  expect(names({ category: 'booster' })).toEqual(['Synthetic Box 3']);
  expect(names({ setId: null, filter: 'missing' })).toEqual(['Synthetic Box 1', 'Synthetic Box 3', 'Synthetic Box 2']);
  expect(catalogProducts(d.a, { gameId: 'demo-game', sort: 'value' }).total).toBe(3);
});

test('reverse: number and name run the whole order backwards; set runs oldest set first with the highest number; date oldest first; no date stays last', async () => {
  const d = await browseDb(tmp(), cleanup);
  for (const sort of ['number', 'name'] as const) {
    const ids = (dir?: 'asc' | 'desc') => everyPage(page => catalogCards(d.a, { gameId: 'demo-game', setId: d.set.id, sort, dir, locale: 'en', page })).map(r => r.id);
    expect(ids('desc'), sort).toEqual(ids().reverse());
    expect(ids('asc'), sort).toEqual(ids());
  }
  expect(catalogCards(d.a, { gameId: 'demo-game', setId: d.set.id, dir: 'desc' }).rows.slice(0, 3).map(r => r.number)).toEqual(['119', '118', '117']);
  const names = (dir?: 'asc' | 'desc') => everyPage(page => catalogGameCards(d.a, { gameId: 'demo-game', sort: 'name', dir, locale: 'en', page })).map(r => r.id);
  expect(names('desc')).toEqual(names().reverse());
  d.db.update(catalogSet).set({ releaseDate: '2020-01-01' }).where(eq(catalogSet.id, d.set.id)).run();
  const reversed = everyPage(page => catalogGameCards(d.a, { gameId: 'demo-game', sort: 'set', dir: 'desc', page }));
  expect(reversed.slice(0, 3).map(r => r.number)).toEqual(['119', '118', '117']);
  expect(reversed.slice(-3).map(r => [r.set.code, r.number])).toEqual([['demo-set', '1'], ['NEW', 'N2'], ['NEW', 'N1']]);
  expect(catalogGameCards(d.a, { gameId: 'demo-game', dir: 'desc', setId: d.newer.id }).rows.map(r => r.number)).toEqual(['N2', 'N1']);
  // Ohne Datum bleibt ein Set in beiden Richtungen am Ende.
  d.db.update(catalogSet).set({ releaseDate: null }).where(eq(catalogSet.id, d.newer.id)).run();
  expect(catalogGameCards(d.a, { gameId: 'demo-game', sort: 'set' }).rows[0].set.code).toBe('demo-set');
  expect(catalogGameCards(d.a, { gameId: 'demo-game', sort: 'set', dir: 'desc' }).rows[0].set.code).toBe('demo-set');
  const products = (dir?: 'asc' | 'desc') => catalogProducts(d.a, { gameId: 'demo-game', sort: 'date', dir }).rows.map(r => r.nameEn);
  expect(products()).toEqual(['Synthetic Box 3', 'Synthetic Box 1', 'Synthetic Box 2']);
  expect(products('desc')).toEqual(products());
  expect(products('asc')).toEqual(['Synthetic Box 1', 'Synthetic Box 3', 'Synthetic Box 2']);
  expect(catalogProducts(d.a, { gameId: 'demo-game', sort: 'name', dir: 'desc' }).rows.map(r => r.nameEn)).toEqual(['Synthetic Box 3', 'Synthetic Box 2', 'Synthetic Box 1']);
});

test('the sort currency is the first account currency: USD first sorts by USD, EUR only by EUR, never converted', async () => {
  const d = await browseDb(tmp(), cleanup);
  const old = fullModule.manifest; cleanup(() => { fullModule.manifest = old; });
  fullModule.manifest = { ...old, sources: { ...old.sources, tcgcsv: { categoryId: 71, subTypes: { Normal: 'plain' } } } };
  await setSourceEnabled(d.a, 'tcgcsv', true);
  const [one, two] = [d.byNumber(1).id, d.byNumber(2).id];
  price(d, [{ itemId: one, minor: 900 }, { itemId: two, minor: 100 }, { itemId: one, minor: 100, source: 'tcgcsv' }, { itemId: two, minor: 900, source: 'tcgcsv' }]);
  const first = () => catalogCards(d.a, { gameId: 'demo-game', setId: d.set.id, sort: 'value' }).rows.slice(0, 2).map(r => r.number);
  expect(first()).toEqual(['1', '2']);
  setAccountCurrenciesSync(d.a, ['USD', 'EUR']);
  expect(first()).toEqual(['2', '1']);
});

test('set stats and product categories without the list equal those of the list, for the head before the list (Spec TCG-27, Nachtrag)', async () => {
  const d = await browseDb(tmp(), cleanup);
  d.own('a', d.byNumber(2).id); d.own('a', d.products[0].id, 1, null);
  expect(catalogSetStats(d.a, 'demo-game', d.set.id)).toEqual(catalogCards(d.a, { gameId: 'demo-game', setId: d.set.id, filter: 'owned' }).set);
  expect(catalogSetStats(d.a, 'demo-game', d.newer.id)).toEqual({ cards: 2, owned: 0, partial: true });
  expect(catalogProductCategories(d.a, 'demo-game')).toEqual(catalogProducts(d.a, { gameId: 'demo-game', q: 'nichts' }).categories);
  expect(catalogSetStats(d.b, 'demo-game', d.set.id).owned).toBe(0);
  d.disable();
  expect(catalogSetStats(d.a, 'demo-game', d.set.id)).toEqual({ cards: 0, owned: 0, partial: false });
  expect(catalogProductCategories(d.a, 'demo-game')).toEqual([]);
});

// Mindestwert (Spec TCG-27 §2b): nur Objekte, deren Sortierwert mindestens `minValue` (Minor) ist; ohne Preis fallen sie heraus.
test('minimum value: only objects at or above the value, with every sort and direction; without a price out; totals and pages follow', async () => {
  const d = await browseDb(tmp(), cleanup);
  const n2 = d.db.select().from(catalogItem).where(eq(catalogItem.number, 'N2')).get()!;
  // 60 Karten im Set mit Preis n * 10, dazu N2 mit 1000; Produkt 1 2000, Produkt 3 500.
  price(d, [...Array.from({ length: 60 }, (_, i) => ({ itemId: d.byNumber(i + 1).id, minor: (i + 1) * 10 })), { itemId: n2.id, minor: 1000 },
    { itemId: product(d, 1), minor: 2000, variant: '' }, { itemId: product(d, 3), minor: 500, variant: '' }]);
  const set = (q: Partial<Parameters<typeof catalogCards>[1]>) => catalogCards(d.a, { gameId: 'demo-game', setId: d.set.id, ...q });
  // Grenze genau gleich zählt (≥): 500 trifft die Karten 50 bis 60.
  expect(set({ minValue: 500 })).toMatchObject({ total: 11, pages: 1 });
  expect(set({ minValue: 500 }).rows.map(r => r.number)).toEqual(Array.from({ length: 11 }, (_, i) => String(50 + i)));
  expect(set({ minValue: 500, dir: 'desc' }).rows.map(r => r.number)[0]).toBe('60');
  expect(set({ minValue: 500, sort: 'value', dir: 'asc' }).rows.map(r => r.number).slice(0, 2)).toEqual(['50', '51']);
  expect(set({ minValue: 500, sort: 'name', locale: 'en' }).rows).toHaveLength(11);
  // Über mehrere Seiten: 10 trifft 60 Karten, zwei Seiten, keine doppelt.
  const pages = [1, 2].flatMap(page => set({ minValue: 10, page }).rows.map(r => r.id));
  expect(set({ minValue: 10 })).toMatchObject({ total: 60, pages: 2 }); expect(new Set(pages).size).toBe(60);
  expect(set({ minValue: 100_000 })).toMatchObject({ total: 0, rows: [], pages: 1 });
  expect(set({ minValue: 500, filter: 'owned' }).total).toBe(0);
  // Alle Karten: über beide Sets, mit Set-Sortierung, umgekehrt und nach Wert.
  const game = (q: Partial<Parameters<typeof catalogGameCards>[1]>) => catalogGameCards(d.a, { gameId: 'demo-game', ...q });
  expect(game({ minValue: 550 }).rows.map(r => r.number)).toEqual(['N2', '55', '56', '57', '58', '59', '60']);
  expect(game({ minValue: 550, dir: 'desc' }).rows.map(r => r.number)).toEqual(['N2', '60', '59', '58', '57', '56', '55']);
  expect(game({ minValue: 550, sort: 'value' }).rows.map(r => r.number)).toEqual(['N2', '60', '59', '58', '57', '56', '55']);
  expect(game({ minValue: 550, setId: d.newer.id }).rows.map(r => r.number)).toEqual(['N2']);
  // Produkte: Box 2 ohne Preis fällt heraus.
  const products = (q: Partial<Parameters<typeof catalogProducts>[1]>) => catalogProducts(d.a, { gameId: 'demo-game', ...q }).rows.map(r => r.nameEn);
  expect(products({ minValue: 500 })).toEqual(['Synthetic Box 3', 'Synthetic Box 1']);
  expect(products({ minValue: 501 })).toEqual(['Synthetic Box 1']);
  expect(products({ minValue: 500, sort: 'value', dir: 'asc' })).toEqual(['Synthetic Box 3', 'Synthetic Box 1']);
  expect(catalogProducts(d.a, { gameId: 'demo-game', minValue: 500 }).total).toBe(2);
});
