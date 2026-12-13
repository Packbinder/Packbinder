import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { moduleFixture, numbered, setRecord } from '../../../tests/helpers/catalog';
import { collectionDb, ownedEarly } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { applyBatch, createApplyRun } from '../catalog/apply';
import { catalogCards, catalogGames, catalogProducts, missingCards, setProgress } from '../catalog/repo/browse';
import { catalogItem } from '../db/schema/catalog';
import { collectionEntry, importPending } from '../db/schema/collection';
import { collectionSnapshot } from '../db/schema/pricing';
import { snapshotAll } from '../pricing/snapshot';
import { collectionValue } from '../pricing/value';
import { moverEntries, ownVariantSince, ownVariantsSince, ownedVariants } from '../pricing/repo/values';
import { addEntry, arriveEntry, deleteEntry, listEntries, updateEntry } from './commands';
import { reviewState } from './confirm';
import { openEntry } from './opening';
import { assignPending } from './pending';
import { entryCounts, listEntryRows, newEntriesInMonth, orderedSummary, searchOwnEntries } from './repo/list';
import { sellEntry } from './sale';
const tmp = useTmpDir(); const cleanup = useCleanup();
const now = new Date('2026-10-22T12:00:00Z');
beforeEach(() => { vi.useFakeTimers({ now, toFake: ['Date'] }); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

// Spec Bestellt §2: Ein bestellter Posten ist gekauft, aber noch nicht da. Er zählt erst nach „Eingetroffen“ zum Bestand.
async function setup() {
  const c = await collectionDb(tmp(), cleanup);
  const kept = await addEntry(c.a, { ...c.input, quantity: 2, purchaseMinor: 100 }); if (!('entry' in kept)) throw new Error('kept');
  const ordered = await addEntry(c.a, { ...c.input, condition: 'LP', quantity: 3, purchaseMinor: 700, purchaseDate: '2026-10-20' }, { ordered: true }); if (!('entry' in ordered)) throw new Error('ordered');
  return { ...c, kept: kept.entry, ordered: ordered.entry };
}
const failsWith = async (run: () => Promise<unknown>, code: string) => expect(await run().then(() => null, (e: { body?: { code?: string } }) => e.body?.code)).toBe(code);

test('adding with ordered stores status and order date: purchase date, otherwise today', async () => {
  const { a, input, ordered } = await setup();
  expect(ordered).toMatchObject({ status: 'ordered', statusAt: '2026-10-20', openedFromEntryId: null });
  const undated = await addEntry(a, { ...input, condition: 'GD' }, { ordered: true }); if (!('entry' in undated)) throw new Error('undated');
  expect(undated.entry).toMatchObject({ status: 'ordered', statusAt: '2026-10-22' });
});

test('ordered entries are missing from value, lists, counts, search, catalog, review and possession', async () => {
  const { a, item, set, kept } = await setup();
  const value = await collectionValue(a, {}, { now });
  expect(value.entries.map(e => e.id)).toEqual([kept.id]);
  expect(value.total.cost).toEqual({ minor: 200, pieces: 2, unknownPieces: 0 });
  expect((await listEntryRows(a, { kind: 'card' }, { now })).rows.map(r => r.id)).toEqual([kept.id]);
  expect(await entryCounts(a)).toEqual({ total: 1, byFolder: { '': 1 }, archived: { opened: 0, sold: 0 } });
  expect((await searchOwnEntries(a, item.nameEn)).map(h => h.id)).toEqual([kept.id]);
  expect((await listEntries(a)).map(e => e.id)).toEqual([kept.id]);
  expect(catalogCards(a, { gameId: 'demo-game', setId: item.setId!, filter: 'owned' }).rows.map(r => [r.id, r.owned])).toEqual([[item.id, 2]]);
  expect(catalogGames(a).find(g => g.id === 'demo-game')).toMatchObject({ cards: { owned: 1 } });
  expect((await reviewState(a)).entries).toBe(1);
  expect((await setProgress(a, { gameId: 'demo-game', setIds: [set.id] })).get(set.id)).toMatchObject({ cards: { owned: 1 } });
  expect(moverEntries(a).map(m => m.entryId)).toEqual([kept.id]);
  expect(newEntriesInMonth(a, '2026-10', 'UTC')).toBe(1);
});

test('only ordered entries: no value, no snapshot row, no possession, no monthly new entry', async () => {
  const { db, b, input } = await setup();
  const made = await addEntry(b, { ...input, purchaseMinor: 500 }, { ordered: true }); if (!('entry' in made)) throw new Error('made');
  ownedEarly(db);
  expect((await collectionValue(b, {}, { now })).entries).toEqual([]);
  expect([...ownVariantsSince(b).keys()]).toEqual([]);
  expect(ownedVariants(b, [input.itemId])).toEqual([]);
  expect(newEntriesInMonth(b, '2026-01', 'UTC')).toBe(0);
  await snapshotAll(now, { db, timezone: 'UTC' });
  expect(db.select().from(collectionSnapshot).where(eq(collectionSnapshot.userId, 'b')).all()).toEqual([]);
});

test('the default archive holds only opened and sold; the ordered view holds only ordered, without a value', async () => {
  const { a, kept, ordered } = await setup();
  await sellEntry(a, kept.id, 1, { date: '2026-10-21', priceMinor: 200, currency: 'EUR' });
  const archive = await listEntryRows(a, { kind: 'card', archive: true }, { now });
  expect(archive.rows.map(r => r.status)).toEqual(['sold']);
  const view = await listEntryRows(a, { kind: 'card', archive: true, archiveStatus: 'ordered' }, { now });
  expect(view.rows.map(r => [r.id, r.status, r.statusAt, r.valueMinor, r.costMinor])).toEqual([[ordered.id, 'ordered', '2026-10-20', null, 2100]]);
});

test('open and sell refuse an ordered entry; editing and deleting work', async () => {
  const { a, ordered, db } = await setup();
  await failsWith(() => sellEntry(a, ordered.id, 1, { date: '2026-10-21', priceMinor: 1, currency: 'EUR' }), 'ENTRY_NOT_ACTIVE');
  const sealed = await addEntry(a, { itemId: 'sealed-item', quantity: 1, language: 'en', condition: 'sealed' }, { ordered: true }); if (!('entry' in sealed)) throw new Error('sealed');
  await failsWith(() => openEntry(a, sealed.entry.id, { quantity: 1, date: '2026-10-21' }), 'ENTRY_NOT_ACTIVE');
  const changed = await updateEntry(a, ordered.id, { quantity: 4, note: 'Unterwegs' });
  expect(changed).toMatchObject({ status: 'ordered', quantity: 4, note: 'Unterwegs', statusAt: '2026-10-20' });
  await deleteEntry(a, ordered.id);
  expect(db.select().from(collectionEntry).where(eq(collectionEntry.id, ordered.id)).get()).toBeUndefined();
});

test('editing the purchase date of an ordered entry moves the order date; clearing it keeps the date', async () => {
  const { a, ordered } = await setup();
  expect(await updateEntry(a, ordered.id, { purchaseDate: '2026-10-18' })).toMatchObject({ statusAt: '2026-10-18', purchaseDate: '2026-10-18' });
  expect(await updateEntry(a, ordered.id, { purchaseDate: null })).toMatchObject({ statusAt: '2026-10-18', purchaseDate: null });
});

test('ordered and active never merge, in neither direction', async () => {
  const { a, input } = await setup();
  const same = { ...input, condition: 'EX', purchaseMinor: 50 };
  const first = await addEntry(a, same, { ordered: true }); if (!('entry' in first)) throw new Error('first');
  const active = await addEntry(a, same, { merge: true }); if (!('entry' in active)) throw new Error('active');
  expect(active.entry.id).not.toBe(first.entry.id);
  expect(active.entry).toMatchObject({ status: 'active', quantity: 1 });
  const again = await addEntry(a, same, { ordered: true, merge: true }); if (!('entry' in again)) throw new Error('again');
  expect(again.entry).toMatchObject({ status: 'ordered', quantity: 1 });
  expect(again.entry.id).not.toBe(first.entry.id);
  expect(again.entry.id).not.toBe(active.entry.id);
});

test('arriving makes the whole entry active: owned since today, purchase data stay, and it counts in the value', async () => {
  const { a, db, ordered } = await setup();
  db.update(collectionEntry).set({ ownedSince: '2026-01-01T00:00:00.000Z' }).where(eq(collectionEntry.id, ordered.id)).run();
  const arrived = await arriveEntry(a, ordered.id, 3);
  expect(arrived).toMatchObject({ id: ordered.id, status: 'active', statusAt: null, quantity: 3, purchaseMinor: 700, purchaseDate: '2026-10-20', ownedSince: now.toISOString() });
  expect((await collectionValue(a, {}, { now })).total.cost.minor).toBe(200 + 2100);
});

test('arriving part of an entry splits it: the rest stays ordered, the arrived part is active and new', async () => {
  const { a, db, ordered } = await setup();
  const arrived = await arriveEntry(a, ordered.id, 1);
  expect(arrived).toMatchObject({ status: 'active', quantity: 1, purchaseMinor: 700, purchaseDate: '2026-10-20', ownedSince: now.toISOString() });
  expect(arrived.id).not.toBe(ordered.id);
  expect(db.select().from(collectionEntry).where(eq(collectionEntry.id, ordered.id)).get()).toMatchObject({ status: 'ordered', quantity: 2, statusAt: '2026-10-20' });
  const second = await arriveEntry(a, ordered.id, 1);
  // Der zweite Teil gehört zum ersten: gleiche Merkmale, ein aktiver Posten.
  expect(second).toMatchObject({ id: arrived.id, status: 'active', quantity: 2 });
});

test('arriving checks owner, status and quantity', async () => {
  const { a, b, kept, ordered } = await setup();
  await failsWith(() => arriveEntry(b, ordered.id, 1), 'NOT_FOUND');
  await failsWith(() => arriveEntry(a, kept.id, 1), 'NOT_ORDERED');
  await failsWith(() => arriveEntry(a, ordered.id, 0), 'INVALID_QUANTITY');
  await failsWith(() => arriveEntry(a, ordered.id, 4), 'INVALID_QUANTITY');
  await failsWith(() => arriveEntry(a, ordered.id, 1.5), 'INVALID_QUANTITY');
});

test('assigning a pending row: the input decides ordered; the row status stays otherwise', async () => {
  const { db, a, item } = await setup();
  const row = (id: string, status: 'active' | 'ordered', purchaseDate: string | null, statusAt: string | null = null) => db.insert(importPending).values({ id, userId: 'a', reason: 'order', kind: 'card', gameId: 'demo-game', name: 'Synthetic', quantity: 1,
    language: 'en', variant: 'plain', condition: 'NM', purchaseMinor: 10, purchaseDate, status, statusAt, itemId: item.id, createdAt: now.toISOString() }).run();
  row('p-active', 'active', '2026-10-19');
  expect((await assignPending(a, 'p-active', { ordered: true })).entry).toMatchObject({ status: 'ordered', statusAt: '2026-10-19' });
  row('p-undated', 'active', null);
  expect((await assignPending(a, 'p-undated', { ordered: true })).entry).toMatchObject({ status: 'ordered', statusAt: '2026-10-22' });
  row('p-ordered', 'ordered', null, '2026-10-17');
  expect((await assignPending(a, 'p-ordered')).entry).toMatchObject({ status: 'ordered', statusAt: '2026-10-17' });
  row('p-off', 'ordered', null, '2026-10-17');
  expect((await assignPending(a, 'p-off', { ordered: false })).entry).toMatchObject({ status: 'active', statusAt: null });
});

test('an opened or sold pending row cannot become ordered', async () => {
  const { db, a, item } = await setup();
  db.insert(importPending).values({ id: 'p-sold', userId: 'a', reason: 'order', kind: 'card', gameId: 'demo-game', name: 'Synthetic', quantity: 1, language: 'en', variant: 'plain', condition: 'NM',
    status: 'sold', statusAt: '2026-10-01', itemId: item.id, createdAt: now.toISOString() }).run();
  await failsWith(() => assignPending(a, 'p-sold', { ordered: true }), 'ENTRY_NOT_ACTIVE');
});

test('summary per currency: pieces, purchase sum and pieces without a price; other accounts see nothing', async () => {
  const { a, b, input } = await setup();
  await addEntry(a, { ...input, condition: 'GD', quantity: 2 }, { ordered: true });
  await addEntry(a, { ...input, condition: 'PL', quantity: 1, purchaseMinor: 300, purchaseCurrency: 'USD' }, { ordered: true });
  expect(await orderedSummary(a)).toEqual({ pieces: 6, withoutPrice: 2, byCurrency: { EUR: 2100, USD: 300 } });
  expect(await orderedSummary(b)).toEqual({ pieces: 0, withoutPrice: 0, byCurrency: {} });
});

// Gegenlesen #81: Der bestellte Posten teilt sonst sein Objekt mit einem aktiven; so fällt ein Leser ohne Status nicht auf.
test('an object owned only as ordered counts as not owned and as missing in catalog, progress and possession', async () => {
  const d = await setup();
  applyBatch(d.db, createApplyRun(moduleFixture, { now: new Date('2026-09-01T12:00:00Z') }), [setRecord, numbered(77)]);
  const other = d.db.select().from(catalogItem).where(eq(catalogItem.number, '77')).get()!;
  const variants = other.variants!;
  const made = await addEntry(d.a, { itemId: other.id, quantity: 1, language: 'en', variant: variants[0], condition: 'NM', purchaseMinor: 100 }, { ordered: true }); if (!('entry' in made)) throw new Error('made');
  const box = await addEntry(d.a, { itemId: 'sealed-item', quantity: 1, language: 'en', condition: 'sealed' }, { ordered: true }); if (!('entry' in box)) throw new Error('box');
  ownedEarly(d.db);
  const setId = other.setId!;
  const listing = (filter: 'owned' | 'missing', master = false) => catalogCards(d.a, { gameId: 'demo-game', setId, filter, master }).rows.map(r => r.id);
  expect(ownVariantSince(d.a, other.id, variants[0])).toBeNull();
  expect(ownVariantSince(d.a, 'sealed-item', null)).toBeNull();
  expect(listing('owned')).not.toContain(other.id);
  expect(listing('missing')).toContain(other.id);
  expect(listing('missing', true)).toContain(other.id);
  expect(catalogCards(d.a, { gameId: 'demo-game', setId }).rows.find(r => r.id === other.id)).toMatchObject({ owned: 0 });
  expect(missingCards(d.a, { gameId: 'demo-game', setId }).map(c => c.id)).toContain(other.id);
  expect(missingCards(d.a, { gameId: 'demo-game', setId, master: true }).find(c => c.id === other.id)!.variants).toEqual(variants);
  expect(catalogProducts(d.a, { gameId: 'demo-game', filter: 'owned' }).total).toBe(0);
  const progress = (await setProgress(d.a, { gameId: 'demo-game', setIds: [setId] })).get(setId)!;
  expect(progress.master.owned).toBe(1);
});
