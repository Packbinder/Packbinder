import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { openPriceFileWrite, pricesDirFor } from '../db/prices/file';
import { catalogGame, catalogItem, catalogPriceKey } from '../db/schema/catalog';
import { collectionEntry, wishlistItem } from '../db/schema/collection';
import { applyBatch, createApplyRun } from '../catalog/apply';
import { card, moduleFixture, setRecord } from '../../../tests/helpers/catalog';
import { setAccountCurrenciesSync } from '../pricing/currency';
import { withReferences } from '../pricing/references';
import { beginImport } from '../pricing/store/import';
import { markGlobalMigrated } from '../pricing/store/markers';
import { setPriceProfileSync } from '../pricing/visibility';
import { setSourceEnabled } from '../settings';
import { wishProductLinks } from '../pricing/link';
import { addWish, addMissingToWishlist, wishlistView, WISHLIST_MAX } from './wishlist';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());
const DAY = '2026-10-22'; const now = new Date('2026-10-22T12:00Z');

// Spec Wunschliste „Preise“: Zeilenpreis und Summe über die zugelassenen Werte; drei Karten mit Normal und Reverse, ein Sealed.
async function setup() {
  const d = await collectionDb(tmp(), cleanup);
  setPriceProfileSync(d.db, 'collector'); markGlobalMigrated(d.db, now);
  applyBatch(d.db, createApplyRun(moduleFixture, { now }), [setRecord, ...[2, 3, 4].map(n => card({ number: String(n), nameEn: `Synthetic ${n}`, variants: ['plain', 'reverse'], sourceKeys: [{ source: 'demo-source', externalId: `card-${n}` }],
    priceKeys: [{ variant: 'plain', source: 'cardmarket', externalId: `c${n}`, field: 'trend' }, { variant: 'reverse', source: 'cardmarket', externalId: `c${n}`, field: 'trend-holo' }, { variant: 'plain', source: 'tcgcsv', externalId: `u${n}`, field: 'marketPrice' }] }))]);
  const item = (n: number) => d.db.select().from(catalogItem).where(eq(catalogItem.number, String(n))).get()!.id;
  d.db.insert(catalogPriceKey).values({ itemId: 'sealed-item', variant: '', source: 'cardmarket', externalId: 'box', field: 'trend' }).run();
  const references = new Map([['trend', { base: 'avg30', confirm: 'avg7' }]]);
  const file = openPriceFileWrite(pricesDirFor(d.db), 'demo-game'); cleanup(() => file.close());
  const eur = beginImport(file, { source: 'cardmarket', scope: withReferences(['c2', 'c3', 'c4', 'box'].flatMap(externalId => ['trend', 'trend-holo'].map(field => ({ externalId, field, history: false }))), references), outliers: { references, threshold: 0.5 } });
  // Karte 2: Normal 5 €, Reverse 2 €. Karte 3: nur Normal, Rohwert 10 € gehalten, zugelassen 1,10 €. Karte 4: kein Preis. Box 40 €.
  eur.add('c2', { trend: 5, 'trend-holo': 2, avg30: 5, avg7: 5 }); eur.add('c3', { trend: 10, avg30: 1, avg7: 1.1 }); eur.add('box', { trend: 40, avg30: 40, avg7: 40 });
  eur.commit({ day: DAY, now, dataCreatedAt: null });
  return { ...d, item, file };
}
const view = (d: Awaited<ReturnType<typeof setup>>, query = {}) => wishlistView(d.a, { locale: 'de', ...query }, { now });

test('a chosen variant shows exactly its price, without one it shows none', async () => {
  const d = await setup();
  await addWish(d.a, { itemId: d.item(3), variant: 'reverse' });
  await addWish(d.a, { itemId: d.item(2), variant: 'plain' });
  const { rows } = await view(d);
  const of = (n: number) => rows.find(r => r.itemId === d.item(n))!;
  expect(of(2).prices).toEqual({ EUR: { minor: 500, variant: 'plain', source: 'cardmarket', priceDay: DAY } });
  expect(of(3).prices).toEqual({});
});

test('without a chosen variant the row takes the lowest admitted price and names the variant; a held outlier counts admitted, not raw', async () => {
  const d = await setup();
  await addWish(d.a, { itemId: d.item(2) });
  await addWish(d.a, { itemId: d.item(3) });
  const { rows, totals } = await view(d);
  expect(rows.find(r => r.itemId === d.item(2))!.prices.EUR).toMatchObject({ minor: 200, variant: 'reverse' });
  expect(rows.find(r => r.itemId === d.item(3))!.prices.EUR).toMatchObject({ minor: 110, variant: 'plain' });
  expect(totals).toEqual({ EUR: { minor: 310, priced: 2, unpriced: 0 } });
});

test('sealed objects have prices; the sum never counts a missing price as 0', async () => {
  const d = await setup();
  await addWish(d.a, { itemId: 'sealed-item' });
  await addWish(d.a, { itemId: d.item(4) });
  const { rows, totals, sources } = await view(d);
  expect(rows.find(r => r.itemId === 'sealed-item')!.prices.EUR).toMatchObject({ minor: 4000, variant: '' });
  expect(rows.find(r => r.itemId === d.item(4))!.prices).toEqual({});
  expect(totals).toEqual({ EUR: { minor: 4000, priced: 1, unpriced: 1 } });
  expect(sources).toEqual([{ source: 'cardmarket', currency: 'EUR', priceDay: DAY }]);
  // Ohne jeden Preis ist die Summe `null`, nie 0.
  const b = await wishlistView(d.b, { locale: 'de' }, { now });
  expect(b.totals).toEqual({ EUR: { minor: null, priced: 0, unpriced: 0 } });
});

test('each account currency has its own total and is never added across', async () => {
  const d = await setup();
  await setSourceEnabled(d.a, 'tcgcsv', true);
  setAccountCurrenciesSync(d.a, ['EUR', 'USD']);
  const usd = beginImport(d.file, { source: 'tcgcsv', currency: 'USD', scope: [{ externalId: 'u2', field: 'marketPrice', history: false }] });
  usd.add('u2', { marketPrice: 7 }); usd.commit({ day: DAY, now, dataCreatedAt: null });
  await addWish(d.a, { itemId: d.item(2) });
  await addWish(d.a, { itemId: d.item(4) });
  const { rows, totals } = await view(d);
  expect(rows.find(r => r.itemId === d.item(2))!.prices).toMatchObject({ EUR: { minor: 200, variant: 'reverse' }, USD: { minor: 700, variant: 'plain' } });
  expect(totals).toEqual({ EUR: { minor: 200, priced: 1, unpriced: 1 }, USD: { minor: 700, priced: 1, unpriced: 1 } });
});

test('profile hobby shows no value and imports nothing new', async () => {
  const d = await setup();
  setPriceProfileSync(d.db, 'hobby');
  await addWish(d.a, { itemId: d.item(2) });
  const { rows, totals } = await view(d);
  expect(rows[0].prices).toEqual({});
  expect(totals).toEqual({ EUR: { minor: null, priced: 0, unpriced: 1 } });
});

test('filter by game, sort by date, name and price in the main currency with no price last, pages of 50', async () => {
  const d = await setup();
  const at = (id: string, iso: string) => d.db.update(wishlistItem).set({ createdAt: iso }).where(eq(wishlistItem.id, id)).run();
  at((await addWish(d.a, { itemId: d.item(4) })).wish.id, '2026-01-01T00:00:00.000Z');
  at((await addWish(d.a, { itemId: d.item(3) })).wish.id, '2026-01-02T00:00:00.000Z');
  at((await addWish(d.a, { itemId: d.item(2) })).wish.id, '2026-01-03T00:00:00.000Z');
  const order = async (sort: 'date' | 'name' | 'price') => (await view(d, { sort })).rows.map(r => r.nameEn);
  expect(await order('date')).toEqual(['Synthetic 2', 'Synthetic 3', 'Synthetic 4']);
  expect(await order('name')).toEqual(['Synthetic 2', 'Synthetic 3', 'Synthetic 4']);
  expect(await order('price')).toEqual(['Synthetic 2', 'Synthetic 3', 'Synthetic 4']);
  expect((await view(d, { gameId: 'other' })).rows).toEqual([]);
  expect((await view(d, { gameId: 'demo-game' })).games).toEqual(['demo-game']);
  // Abgeschaltetes Spiel: nichts sichtbar, der Wunsch bleibt erhalten.
  d.db.update(catalogGame).set({ enabled: false }).where(eq(catalogGame.id, 'demo-game')).run();
  expect((await view(d)).rows).toEqual([]);
  d.db.update(catalogGame).set({ enabled: true }).where(eq(catalogGame.id, 'demo-game')).run();
  d.db.insert(wishlistItem).values(Array.from({ length: 60 }, (_, i) => ({ id: `w${i}`, userId: 'a', itemId: 'sealed-item', language: `l${i}`, createdAt: '2025-01-01T00:00:00.000Z' }))).run();
  const second = await view(d, { page: 2 });
  expect(second).toMatchObject({ page: 2, pages: 2, total: 63, pageSize: 50 });
  expect(second.rows).toHaveLength(13);
  // Die Summe gilt für die ganze Liste, nicht für die Seite.
  expect(second.totals.EUR.priced).toBe(62);
});

test('„already in the collection“ counts only active entries of the same object', async () => {
  const d = await setup();
  await addWish(d.a, { itemId: d.item(2), variant: 'reverse' });
  const owned = async () => (await view(d)).rows[0].owned;
  expect(await owned()).toBe(false);
  const entry = (status: 'active' | 'sold' | 'ordered') => d.db.insert(collectionEntry).values({ id: `e-${status}`, userId: 'a', itemId: d.item(2), quantity: 1, language: 'en', variant: 'plain', condition: 'NM', status, createdAt: 'now', updatedAt: 'now' }).run();
  entry('sold');
  expect(await owned()).toBe(false);
  // Spec Bestellt §2: Ein bestellter Posten ist noch nicht im Bestand.
  entry('ordered');
  expect(await owned()).toBe(false);
  entry('active');
  expect(await owned()).toBe(true);
});

test('adding the missing cards: one transaction, base without variant, master per missing variant, idempotent, up to the limit', async () => {
  const d = await setup();
  const set = d.db.select().from(catalogItem).where(eq(catalogItem.id, d.item(2))).get()!.setId!;
  const own = (n: number, variant: string, status: 'active' | 'sold' = 'active') => d.db.insert(collectionEntry).values({ id: `own-${n}-${variant}`, userId: 'a', itemId: d.item(n), quantity: 1, language: 'en', variant, condition: 'NM', status, createdAt: 'now', updatedAt: 'now' }).run();
  own(2, 'plain');
  own(3, 'plain', 'sold');
  const rows = () => d.db.select().from(wishlistItem).where(eq(wishlistItem.userId, 'a')).all();
  const base = await addMissingToWishlist(d.a, { gameId: 'demo-game', setId: set, master: false });
  // Karte 1 aus dem Set der Testdaten, 3 und 4 fehlen; Karte 2 besitzt das Konto.
  expect(base).toEqual({ added: 3, capped: 0 });
  expect(rows().every(r => r.variant === null && r.language === null)).toBe(true);
  expect(rows().map(r => r.itemId)).not.toContain(d.item(2));
  expect(await addMissingToWishlist(d.a, { gameId: 'demo-game', setId: set, master: false })).toEqual({ added: 0, capped: 0 });
  const master = await addMissingToWishlist(d.a, { gameId: 'demo-game', setId: set, master: true });
  // Fehlende Varianten: Karte 2 Reverse, Karte 3 und 4 je Normal und Reverse, Karte 1 je nach Testdaten.
  expect(master.added).toBeGreaterThanOrEqual(5);
  expect(rows().filter(r => r.itemId === d.item(2)).map(r => r.variant)).toEqual(['reverse']);
  // Die Wünsche ohne Merkmale aus der Basis sind ersetzt, die Karte zählt nicht doppelt.
  expect(rows().filter(r => r.variant === null)).toEqual([]);
  expect(await addMissingToWishlist(d.a, { gameId: 'demo-game', setId: set, master: true })).toEqual({ added: 0, capped: 0 });
  // Bis zur Grenze: der Rest wird gezählt, nichts Bestehendes ändert sich.
  await d.db.delete(wishlistItem).where(eq(wishlistItem.userId, 'b')).run();
  d.db.insert(wishlistItem).values(Array.from({ length: WISHLIST_MAX - 2 }, (_, i) => ({ id: `b${i}`, userId: 'b', itemId: 'sealed-item', language: `l${i}`, createdAt: 'now' }))).run();
  expect(await addMissingToWishlist(d.b, { gameId: 'demo-game', setId: set, master: false })).toEqual({ added: 2, capped: 2 });
  await expect(addMissingToWishlist(d.a, { gameId: 'demo-game', setId: 'other-set', master: false })).resolves.toEqual({ added: 0, capped: 0 });
});

test('offers link like in the collection, with the chosen language only; another account gets nothing', async () => {
  const d = await setup();
  const free = (await addWish(d.a, { itemId: d.item(2) })).wish; const de = (await addWish(d.a, { itemId: d.item(2), language: 'de' })).wish;
  const links = await wishProductLinks(d.a, [free.id, de.id]);
  expect(links[free.id]).toContain('sellerCountry=7'); expect(links[free.id]).not.toContain('language=');
  expect(links[de.id]).toContain('language=3');
  expect(await wishProductLinks(d.b, [free.id])).toEqual({});
});

// Entscheid Orchestrator (Gegenlesen #80): Master ersetzt einen Wunsch ohne Merkmale und ohne Notiz, sonst zählte die Summe die Karte doppelt.
test('the master set replaces a wish without traits and note in one transaction; a note or a language keeps it', async () => {
  const d = await setup();
  const set = d.db.select().from(catalogItem).where(eq(catalogItem.id, d.item(2))).get()!.setId!;
  const rows = (n: number) => d.db.select().from(wishlistItem).where(eq(wishlistItem.itemId, d.item(n))).all().filter(r => r.userId === 'a');
  await addWish(d.a, { itemId: d.item(2) });
  await addWish(d.a, { itemId: d.item(3), note: 'Synthetic' });
  await addWish(d.a, { itemId: d.item(4), language: 'de' });
  await addMissingToWishlist(d.a, { gameId: 'demo-game', setId: set, master: true });
  expect(rows(2).map(r => r.variant).sort()).toEqual(['plain', 'reverse']);
  expect(rows(3).map(r => r.variant ?? 'none').sort()).toEqual(['none', 'plain', 'reverse']);
  expect(rows(3).find(r => r.variant === null)?.note).toBe('Synthetic');
  expect(rows(4).map(r => r.variant ?? 'none').sort()).toEqual(['none', 'plain', 'reverse']);
  // Ein zweiter Klick ändert nichts mehr.
  expect(await addMissingToWishlist(d.a, { gameId: 'demo-game', setId: set, master: true })).toEqual({ added: 0, capped: 0 });
});

test('at the limit a replaced wish frees its place', async () => {
  const d = await setup();
  const set = d.db.select().from(catalogItem).where(eq(catalogItem.id, d.item(2))).get()!.setId!;
  // Nur Karte 2 fehlt noch: Die übrigen Karten besitzt das Konto in jeder Variante.
  for (const item of d.db.select().from(catalogItem).where(eq(catalogItem.setId, set)).all()) if (item.id !== d.item(2)) for (const variant of item.variants ?? []) d.db.insert(collectionEntry).values({ id: `own-${item.id}-${variant}`, userId: 'a', itemId: item.id, quantity: 1, language: 'en', variant, condition: 'NM', createdAt: 'now', updatedAt: 'now' }).run();
  const fill = (n: number) => d.db.insert(wishlistItem).values(Array.from({ length: n }, (_, i) => ({ id: `f${i}`, userId: 'a', itemId: 'sealed-item', language: `l${i}`, createdAt: 'now' }))).run();
  const wish = (await addWish(d.a, { itemId: d.item(2) })).wish;
  fill(WISHLIST_MAX - 1);
  expect(await addMissingToWishlist(d.a, { gameId: 'demo-game', setId: set, master: true })).toEqual({ added: 1, capped: 1 });
  const rows = () => d.db.select().from(wishlistItem).where(eq(wishlistItem.itemId, d.item(2))).all();
  expect(rows().map(r => r.variant)).toEqual(['plain']);
  expect(rows().map(r => r.id)).not.toContain(wish.id);
  expect(d.db.select().from(wishlistItem).where(eq(wishlistItem.userId, 'a')).all()).toHaveLength(WISHLIST_MAX);
});

// Nachprüfung #80: Sind schon alle Varianten gewünscht, gibt es nichts zu ersetzen: Der Wunsch ohne Merkmale bleibt und zählt weiter zusätzlich.
test('with every variant already wished the plain wish stays', async () => {
  const d = await setup();
  const set = d.db.select().from(catalogItem).where(eq(catalogItem.id, d.item(2))).get()!.setId!;
  for (const item of d.db.select().from(catalogItem).where(eq(catalogItem.setId, set)).all()) if (item.id !== d.item(2)) for (const variant of item.variants ?? []) d.db.insert(collectionEntry).values({ id: `own-${item.id}-${variant}`, userId: 'a', itemId: item.id, quantity: 1, language: 'en', variant, condition: 'NM', createdAt: 'now', updatedAt: 'now' }).run();
  const plain = (await addWish(d.a, { itemId: d.item(2) })).wish;
  const variants = d.db.select().from(catalogItem).where(eq(catalogItem.id, d.item(2))).get()!.variants!;
  for (const variant of variants) await addWish(d.a, { itemId: d.item(2), variant });
  expect(await addMissingToWishlist(d.a, { gameId: 'demo-game', setId: set, master: true })).toEqual({ added: 0, capped: 0 });
  const rows = d.db.select().from(wishlistItem).where(eq(wishlistItem.itemId, d.item(2))).all();
  expect(rows.map(r => r.id)).toContain(plain.id);
  expect(rows).toHaveLength(variants.length + 1);
});
