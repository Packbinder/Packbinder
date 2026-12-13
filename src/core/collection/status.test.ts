import { eq, inArray } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb, ownedEarly } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { collectionEntry } from '../db/schema/collection';
import { collectionSnapshot } from '../db/schema/pricing';
import { catalogCards, catalogGames, catalogProducts } from '../catalog/repo/browse';
import { collectionValue } from '../pricing/value';
import { ownVariantsSince, ownedVariants, ownVariantSince } from '../pricing/repo/values';
import { snapshotAll } from '../pricing/snapshot';
import { addEntry, deleteEntry, listEntries, updateEntry } from './commands';
import { reviewState } from './confirm';
import { confirmationAccount, reviewGameIds } from './repo/products';
import { entryCounts, listEntryRows, searchOwnEntries } from './repo/list';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
const now = new Date('2026-10-22T12:00:00Z');

// Spec Öffnen §1: nur `active` zählt. Ein geöffnetes Display und ein verkaufter Kartenposten behalten ihre Daten, tauchen aber in keinem
// Leser auf: Wert, Einstand, Liste, Zahlen, Suche, Katalog, Prüfen, Besitzbeginn, Tagesstand, Addon-Liste.
async function setup() {
  const c = await collectionDb(tmp(), cleanup);
  const card = { ...c.input, quantity: 2, purchaseMinor: 100 };
  const kept = await addEntry(c.a, card); if (!('entry' in kept)) throw new Error('kept');
  const sold = await addEntry(c.a, { ...card, condition: 'LP', quantity: 3, purchaseMinor: 700 }); if (!('entry' in sold)) throw new Error('sold');
  const opened = await addEntry(c.a, { itemId: 'sealed-item', quantity: 1, language: 'en', condition: 'sealed', purchaseMinor: 5000 }); if (!('entry' in opened)) throw new Error('opened');
  c.db.update(collectionEntry).set({ status: 'sold', statusAt: '2026-10-20' }).where(eq(collectionEntry.id, sold.entry.id)).run();
  c.db.update(collectionEntry).set({ status: 'opened', statusAt: '2026-10-21' }).where(eq(collectionEntry.id, opened.entry.id)).run();
  ownedEarly(c.db);
  return { ...c, kept: kept.entry, sold: sold.entry, opened: opened.entry };
}

test('value, list, counts, search and the addon list see only active entries', async () => {
  const { a, kept, sold, opened, item } = await setup();
  const value = await collectionValue(a, {}, { now });
  expect(value.entries.map(e => e.id)).toEqual([kept.id]);
  expect(value.total.cost).toEqual({ minor: 200, pieces: 2, unknownPieces: 0 });
  expect(value.byKind.sealed).toBeUndefined();
  expect((await listEntryRows(a, { kind: 'card' }, { now })).rows.map(r => r.id)).toEqual([kept.id]);
  expect((await listEntryRows(a, { kind: 'sealed' }, { now })).total).toBe(0);
  expect(await entryCounts(a)).toEqual({ total: 1, byFolder: { '': 1 }, archived: { opened: 1, sold: 1 } });
  expect((await searchOwnEntries(a, item.nameEn)).map(h => h.id)).toEqual([kept.id]);
  expect((await listEntries(a)).map(e => e.id)).toEqual([kept.id]);
  // Die Daten bleiben am Posten erhalten.
  expect((await listEntries(a)).some(e => e.id === sold.id || e.id === opened.id)).toBe(false);
});

test('catalog, review and possession only count active entries', async () => {
  const { db, a, kept, item } = await setup();
  expect(catalogProducts(a, { gameId: 'demo-game', filter: 'owned' }).total).toBe(0);
  expect(catalogCards(a, { gameId: 'demo-game', setId: item.setId!, filter: 'owned' }).rows.map(r => [r.id, r.owned])).toEqual([[item.id, 2]]);
  expect(catalogGames(a).find(g => g.id === 'demo-game')).toMatchObject({ cards: { owned: 1 }, ownedProducts: 0 });
  expect(confirmationAccount({ ...a }).entries).toBe(1);
  expect((await reviewState(a)).entries).toBe(1);
  expect(ownedVariants(a, [item.id, 'sealed-item']).map(v => v.itemId)).toEqual([item.id]);
  expect([...ownVariantsSince(a).keys()]).toEqual([`${item.id}\tplain\ten`, `${item.id}\tplain`]);
  expect(ownVariantSince(a, 'sealed-item', null)).toBeNull();
  expect(reviewGameIds(a)).toEqual(['demo-game']);
  db.update(collectionEntry).set({ status: 'opened' }).where(eq(collectionEntry.id, kept.id)).run();
  expect(reviewGameIds(a)).toEqual([]);
  expect(ownVariantsSince(a).size).toBe(0);
  expect(ownVariantSince(a, item.id, 'plain')).toBeNull();
});

test('the daily snapshot counts only active entries', async () => {
  const { db } = await setup();
  await snapshotAll(now, { db, timezone: 'UTC' });
  const rows = db.select().from(collectionSnapshot).where(inArray(collectionSnapshot.userId, ['a'])).all();
  expect(rows.map(r => [r.kind, r.pieces, r.costMinor])).toEqual([['card', 2, 200]]);
});

test('merging only joins active entries without origin and without a manual price', async () => {
  const { db, a, input, opened } = await setup();
  const twin = await addEntry(a, { itemId: 'sealed-item', quantity: 1, language: 'en', condition: 'sealed', purchaseMinor: 5000 }, { merge: true });
  expect('entry' in twin && twin.entry.id !== opened.id && twin.entry.quantity === 1).toBe(true);
  const content = await addEntry(a, { ...input, condition: 'GD' }); if (!('entry' in content)) throw new Error('content');
  db.update(collectionEntry).set({ openedFromEntryId: opened.id }).where(eq(collectionEntry.id, content.entry.id)).run();
  const second = await addEntry(a, { ...input, condition: 'GD' });
  expect('duplicateOf' in second).toBe(false);
  if ('entry' in second) await deleteEntry(a, second.entry.id);
  db.update(collectionEntry).set({ openedFromEntryId: null, purchaseManual: true }).where(eq(collectionEntry.id, content.entry.id)).run();
  const third = await addEntry(a, { ...input, condition: 'GD' });
  expect('entry' in third && third.entry.id !== content.entry.id).toBe(true);
});

test('a price counts as manual only on opening content and only when it really changes', async () => {
  const { db, a, input, kept, opened } = await setup();
  const content = await addEntry(a, { ...input, condition: 'GD' }); if (!('entry' in content)) throw new Error('content');
  db.update(collectionEntry).set({ openedFromEntryId: opened.id, purchaseMinor: 250 }).where(eq(collectionEntry.id, content.entry.id)).run();
  // Die Oberfläche sendet den Preis bei einer Notizänderung mit: nicht von Hand.
  expect((await updateEntry(a, content.entry.id, { note: 'n', purchaseMinor: 250, purchaseCurrency: 'EUR' })).purchaseManual).toBe(false);
  expect((await updateEntry(a, content.entry.id, { purchaseMinor: 300 })).purchaseManual).toBe(true);
  expect((await updateEntry(a, content.entry.id, { note: 'm', purchaseMinor: 300 })).purchaseManual).toBe(true);
  // Ein geleerter Preis gibt den Posten der Verteilung zurück.
  expect((await updateEntry(a, content.entry.id, { purchaseMinor: null })).purchaseManual).toBe(false);
  // Ohne Herkunft bleibt jeder Posten ohne Kennzeichen, damit er weiter zusammenführt.
  expect((await updateEntry(a, kept.id, { purchaseMinor: 999 })).purchaseManual).toBe(false);
});

test('an opened entry stays sealed', async () => {
  const { a, input, opened } = await setup();
  await expect(updateEntry(a, opened.id, { ...input, itemId: input.itemId, ownProductId: null })).rejects.toThrow('OPENED_STAYS_SEALED');
  expect((await updateEntry(a, opened.id, { note: 'still sealed' })).status).toBe('opened');
});

test('the archive lists opened and sold entries with their date; content names its opening; counts show the archive', async () => {
  const { db, a, input, kept, sold, opened } = await setup();
  const content = await addEntry(a, { ...input, condition: 'EX' }); if (!('entry' in content)) throw new Error('content');
  db.update(collectionEntry).set({ openedFromEntryId: opened.id }).where(eq(collectionEntry.id, content.entry.id)).run();
  const sealed = await listEntryRows(a, { kind: 'sealed', archive: true }, { now });
  expect(sealed.rows.map(r => [r.id, r.status, r.statusAt, r.costMinor, r.basis])).toEqual([[opened.id, 'opened', '2026-10-21', 5000, 'none']]);
  expect((await listEntryRows(a, { kind: 'card', archive: true }, { now })).rows.map(r => [r.id, r.status])).toEqual([[sold.id, 'sold']]);
  const cards = (await listEntryRows(a, { kind: 'card' }, { now })).rows;
  expect(cards.find(r => r.id === content.entry.id)!.openedFrom).toEqual({ id: opened.id, name: { en: 'Demo Card', de: 'Überraschung' }, statusAt: '2026-10-21' });
  expect(cards.find(r => r.id === kept.id)).toMatchObject({ status: 'active', statusAt: null, openedFrom: null, purchaseManual: false });
  expect(await entryCounts(a)).toEqual({ total: 2, byFolder: { '': 2 }, archived: { opened: 1, sold: 1 } });
});

// Nachbesserung PR #59, medium 11: der Herkunftsverweis springt zu genau dieser Öffnung im Archiv.
test('the archive can show exactly one entry of the account', async () => {
  const { a, b, opened } = await setup();
  expect((await listEntryRows(a, { kind: 'sealed', archive: true, entryId: opened.id }, { now })).rows.map(r => r.id)).toEqual([opened.id]);
  expect((await listEntryRows(a, { kind: 'sealed', archive: true, entryId: 'missing' }, { now })).total).toBe(0);
  expect((await listEntryRows(b, { kind: 'sealed', archive: true, entryId: opened.id }, { now })).total).toBe(0);
});
