import { and, eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { cardmarket } from '../../../modules/sources/cardmarket';
import { catalogItem, catalogPriceKey } from '../db/schema/catalog';
import { collectionEntry, entryPhoto } from '../db/schema/collection';
import { syncPrices } from '../pricing/import';
import { collectionValue } from '../pricing/value';
import { setPriceProfileSync, type PriceProfile } from '../pricing/visibility';
import { exportCollection } from '../exchange/export';
import { restoreCollection } from '../exchange/restore';
import { addEntry, deleteEntry, updateEntry } from './commands';
import { addOpeningContent, distribute, openEntry, openingView, previewOpening, resetOpening } from './opening';
import type { Entry, EntryInput } from './types';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

// Spec Öffnen §2 mit festen Zahlen (Plan O2): Display (Sealed) zu 1000 Cent, geöffnet am 2026-10-01. Marktwerte an diesem Tag:
// Karte X 300, Karte Y 100, Booster 400; Karte Z hat keinen Preis-Schlüssel. Konto c hält je ein Stück, damit die Preise geladen werden.
const DAY = '2026-10-01';
async function instance(profile: PriceProfile = 'pro') {
  const c = await collectionDb(tmp(), cleanup); const { db, item } = c;
  db.delete(catalogPriceKey).run();
  const card = (id: string) => ({ ...item, id, number: id, numberKey: id, slug: `synthetic-${id}`, nameEn: `Synthetic ${id}`, nameSearch: `synthetic ${id}` });
  db.insert(catalogItem).values([card('x'), card('y'), card('z'), { ...item, id: 'booster', kind: 'sealed', setId: null, number: null, numberKey: null, variants: null, category: 'booster', slug: 'synthetic-booster', nameEn: 'Synthetic booster', nameSearch: 'synthetic booster' }]).run();
  db.insert(catalogPriceKey).values([
    { itemId: 'x', variant: 'plain', source: 'cardmarket', externalId: 'px', field: 'trend' },
    { itemId: 'y', variant: 'plain', source: 'cardmarket', externalId: 'py', field: 'trend' },
    { itemId: 'booster', variant: '', source: 'cardmarket', externalId: 'pb', field: 'trend' },
  ]).run();
  for (const itemId of ['x', 'y', 'z']) await addEntry(c.c, { itemId, quantity: 1, language: 'en', variant: 'plain', condition: 'NM' });
  await addEntry(c.c, { itemId: 'booster', quantity: 1, language: 'en', condition: 'sealed' });
  const prices: Record<string, Record<string, number>> = { px: { trend: 300, avg30: 300, avg7: 300 }, py: { trend: 100, avg30: 100, avg7: 100 }, pb: { trend: 400, avg30: 400, avg7: 400 } };
  const source = { ...cardmarket, async *priceGuide() { for (const [externalId, fields] of Object.entries(prices)) yield { externalId, fields }; }, priceGuideCreatedAt: () => '2026-10-01T02:00:00+0200' };
  await syncPrices({ db, gameId: 'demo-game', now: new Date(`${DAY}T06:00:00.000Z`), timezone: 'UTC', sources: [source], signal: new AbortController().signal });
  setPriceProfileSync(db, profile);
  const cardInput = (itemId: string, quantity = 1, extra: Partial<EntryInput> = {}): EntryInput => ({ itemId, quantity, language: 'en', variant: 'plain', condition: 'NM', ...extra });
  const sealedInput = (itemId: string, quantity = 1, extra: Partial<EntryInput> = {}): EntryInput => ({ itemId, quantity, language: 'en', condition: 'sealed', ...extra });
  const display = async (purchaseMinor: number | null = 1000, quantity = 1) => {
    const r = await addEntry(c.a, sealedInput('sealed-item', quantity, { purchaseMinor })); if (!('entry' in r)) throw new Error('dup'); return r.entry;
  };
  const rows = () => db.select().from(collectionEntry).where(eq(collectionEntry.userId, 'a')).orderBy(collectionEntry.createdAt, collectionEntry.id).all();
  const content = (openingId: string) => rows().filter(r => r.openedFromEntryId === openingId);
  // Preis je Stück und Menge je Objekt, sortiert: [Objekt, Preis, Menge].
  const prices_ = (list: Entry[]) => list.map(r => [r.itemId, r.purchaseMinor, r.quantity] as const).sort((p, q) => `${p[0]}${p[1]}`.localeCompare(`${q[0]}${q[1]}`));
  const activeCost = async () => (await collectionValue(c.a, {}, { now: new Date(`${DAY}T12:00:00Z`), timezone: 'UTC' })).total.cost;
  return { ...c, cardInput, sealedInput, display, rows, content, prices: prices_, activeCost };
}

test('opening splits a larger entry and keeps the cost of the opened pieces', async () => {
  const t = await instance();
  const box = await t.display(1000, 3);
  const opened = await openEntry(t.a, box.id, { quantity: 1, date: DAY });
  expect(opened).toMatchObject({ status: 'opened', statusAt: DAY, quantity: 1, purchaseMinor: 1000, ownedSince: box.ownedSince });
  expect(t.rows().filter(r => r.itemId === 'sealed-item').map(r => [r.status, r.quantity])).toEqual([['active', 2], ['opened', 1]]);
  expect((await t.activeCost()).minor).toBe(2000);
  await expect(openEntry(t.a, opened.id, { quantity: 1, date: DAY })).rejects.toThrow('ENTRY_NOT_ACTIVE');
  await expect(openEntry(t.a, box.id, { quantity: 3, date: DAY })).rejects.toThrow('INVALID_QUANTITY');
  await expect(openEntry(t.a, box.id, { quantity: 1, date: '2999-01-01' })).rejects.toThrow('INVALID_DATE');
  const card = await addEntry(t.a, t.cardInput('x')); if (!('entry' in card)) throw new Error('dup');
  await expect(openEntry(t.a, card.entry.id, { quantity: 1, date: DAY })).rejects.toThrow('OPEN_SEALED_ONLY');
  await expect(openEntry(t.b, box.id, { quantity: 1, date: DAY })).rejects.toThrow('NOT_FOUND');
});

test('mixed prices: weight by market value, missing price weighs the average', async () => {
  const t = await instance();
  const box = await openEntry(t.a, (await t.display()).id, { quantity: 1, date: DAY });
  await addOpeningContent(t.a, box.id, [t.cardInput('x'), t.cardInput('y', 2), t.cardInput('z')]);
  // Gewichte: X 300·3 = 900, Y 100·3 = 300 je Stück, Z = 300 + 200 = 500 → 450 / 150 / 250.
  expect(t.prices(t.content(box.id))).toEqual([['x', 450, 1], ['y', 150, 2], ['z', 250, 1]]);
  expect(t.content(box.id).every(r => r.purchaseCurrency === 'EUR' && !r.purchaseManual && r.status === 'active')).toBe(true);
  expect(await t.activeCost()).toMatchObject({ minor: 1000, unknownPieces: 0 });
});

test('without any price the cost is split evenly in whole cents, splitting an entry for the remainder', async () => {
  const t = await instance();
  const box = await openEntry(t.a, (await t.display()).id, { quantity: 1, date: DAY });
  await addOpeningContent(t.a, box.id, [t.cardInput('z', 3)]);
  expect(t.prices(t.content(box.id))).toEqual([['z', 333, 2], ['z', 334, 1]]);
  expect((await t.activeCost()).minor).toBe(1000);
  // Erneutes Verteilen fügt die Rundungszwillinge zusammen und teilt wieder genau einmal.
  await distribute(t.a, box.id); await distribute(t.a, box.id);
  expect(t.prices(t.content(box.id))).toEqual([['z', 333, 2], ['z', 334, 1]]);
});

test('adding content later redistributes; notes keep the share automatic, a changed price stays manual', async () => {
  const t = await instance();
  const box = await openEntry(t.a, (await t.display()).id, { quantity: 1, date: DAY });
  await addOpeningContent(t.a, box.id, [t.cardInput('x'), t.cardInput('y', 2), t.cardInput('z')]);
  // Nur die Notiz ändern (die Oberfläche sendet den Preis mit): bleibt automatisch.
  const x = t.content(box.id).find(r => r.itemId === 'x')!;
  expect(await updateEntry(t.a, x.id, { note: 'nur Notiz', purchaseMinor: 450, purchaseCurrency: 'EUR' })).toMatchObject({ purchaseManual: false, purchaseMinor: 450 });
  await addOpeningContent(t.a, box.id, [t.cardInput('y')]);
  // Y jetzt 3 Stück: X 300·4 = 1200, Y 400 je Stück, Z 600 → 400 / 133,3 / 200; ein Cent Rest an ein Y-Stück.
  expect(t.prices(t.content(box.id))).toEqual([['x', 400, 1], ['y', 133, 2], ['y', 134, 1], ['z', 200, 1]]);
  expect((await t.activeCost()).minor).toBe(1000);
  // Preis von Hand an Z: bleibt und wird abgezogen; 700 für X (1200) und Y (je 400) → 350 / 116,7, zwei Cent an Y.
  const z = t.content(box.id).find(r => r.itemId === 'z')!;
  expect(await updateEntry(t.a, z.id, { purchaseMinor: 300 })).toMatchObject({ purchaseManual: true });
  expect(t.prices(t.content(box.id))).toEqual([['x', 350, 1], ['y', 116, 1], ['y', 117, 2], ['z', 300, 1]]);
  await addOpeningContent(t.a, box.id, [t.cardInput('y')]);
  // Y 4 Stück: X 300·5 = 1500, Y je 500 → W = 3500 → 300 / 100.
  expect(t.prices(t.content(box.id))).toEqual([['x', 300, 1], ['y', 100, 4], ['z', 300, 1]]);
  expect((await t.activeCost()).minor).toBe(1000);
  // Auch nach Export → Wiederherstellen: die Notiz bleibt automatisch, der Preis von Hand bleibt.
  await restoreCollection(t.b, JSON.stringify(await exportCollection(t.a)));
  const restoredBox = t.db.select().from(collectionEntry).where(and(eq(collectionEntry.userId, 'b'), eq(collectionEntry.status, 'opened'))).get()!;
  await addOpeningContent(t.b, restoredBox.id, [t.cardInput('y')]);
  const restored = t.db.select().from(collectionEntry).where(and(eq(collectionEntry.userId, 'b'), eq(collectionEntry.openedFromEntryId, restoredBox.id))).all();
  // 700 für X (300·6 = 1800) und 5 Y (je 600) → 262,5 / 87,5; drei Cent Rest: X zuerst, dann zwei Y.
  expect(t.prices(restored)).toEqual([['x', 263, 1], ['y', 87, 3], ['y', 88, 2], ['z', 300, 1]]);
  expect(restored.find(r => r.itemId === 'x')).toMatchObject({ note: 'nur Notiz', purchaseManual: false });
  expect(restored.find(r => r.itemId === 'z')).toMatchObject({ purchaseManual: true });
});

test('manual prices above the amount leave 0 for the rest and flag the opening', async () => {
  const t = await instance();
  const box = await openEntry(t.a, (await t.display()).id, { quantity: 1, date: DAY });
  await addOpeningContent(t.a, box.id, [t.cardInput('x'), t.cardInput('y', 2, { purchaseMinor: 600 })]);
  expect(t.prices(t.content(box.id))).toEqual([['x', 0, 1], ['y', 600, 2]]);
  expect((await openingView(t.a, box.id)).manualExceeds).toBe(true);
  // Sollwert: aktiver Einstand = Summe der von Hand gesetzten Preise.
  expect((await t.activeCost()).minor).toBe(1200);
});

test('unknown cost: content stays without purchase price except manual prices', async () => {
  const t = await instance();
  const box = await openEntry(t.a, (await t.display(null)).id, { quantity: 1, date: DAY });
  await addOpeningContent(t.a, box.id, [t.cardInput('x'), t.cardInput('y', 2, { purchaseMinor: 50 })]);
  expect(t.prices(t.content(box.id))).toEqual([['x', null, 1], ['y', 50, 2]]);
  expect(await t.activeCost()).toMatchObject({ minor: 100, pieces: 2, unknownPieces: 1 });
});

test('recursive over two levels: display → boosters → cards keeps the top cost', async () => {
  const t = await instance();
  const box = await openEntry(t.a, (await t.display()).id, { quantity: 1, date: DAY });
  await addOpeningContent(t.a, box.id, [t.sealedInput('booster', 2), t.cardInput('x')]);
  // Booster 400·3 = 1200 je Stück, X 900: W = 3300 → Booster 363,6, X 272,7; zwei Cent Rest: zuerst X, dann ein Booster.
  expect(t.prices(t.content(box.id))).toEqual([['booster', 363, 1], ['booster', 364, 1], ['x', 273, 1]]);
  const booster = t.content(box.id).find(r => r.itemId === 'booster' && r.purchaseMinor === 364)!;
  const inner = await openEntry(t.a, booster.id, { quantity: 1, date: DAY });
  await addOpeningContent(t.a, inner.id, [t.cardInput('y'), t.cardInput('z')]);
  // Die Öffnung verteilt von oben neu: der Rundungscent geht jetzt an den früheren Booster, die innere Öffnung trägt 363.
  expect(t.prices(t.content(inner.id))).toEqual([['y', 182, 1], ['z', 181, 1]]);
  expect((await t.activeCost()).minor).toBe(1000);
  // Nachtragen oben verteilt bis zu den Blättern neu: Booster je 400·4, X je 300·4 → 285,7 / 214,3; zwei Cent an die Booster.
  await addOpeningContent(t.a, box.id, [t.cardInput('x')]);
  expect(t.prices(t.content(box.id))).toEqual([['booster', 286, 1], ['booster', 286, 1], ['x', 214, 2]]);
  expect(t.prices(t.content(inner.id))).toEqual([['y', 143, 1], ['z', 143, 1]]);
  expect((await t.activeCost()).minor).toBe(1000);
  expect((await openingView(t.a, box.id)).content.map(r => r.status).sort()).toEqual(['active', 'active', 'opened']);
});

test('changing or deleting content and changing the opened cost keep the active cost equal to the top cost', async () => {
  const t = await instance();
  const box = await openEntry(t.a, (await t.display()).id, { quantity: 1, date: DAY });
  await addOpeningContent(t.a, box.id, [t.cardInput('x'), t.cardInput('y', 2), t.cardInput('z')]);
  await deleteEntry(t.a, t.content(box.id).find(r => r.itemId === 'z')!.id);
  expect((await t.activeCost()).minor).toBe(1000);
  await updateEntry(t.a, t.content(box.id).find(r => r.itemId === 'y')!.id, { quantity: 5 });
  expect((await t.activeCost()).minor).toBe(1000);
  await updateEntry(t.a, box.id, { purchaseMinor: 1200 });
  expect((await t.activeCost()).minor).toBe(1200);
});

test('reset by removing the content: active cost equals the product cost', async () => {
  const t = await instance();
  const box = await t.display(1000, 2);
  const opened = await openEntry(t.a, box.id, { quantity: 1, date: DAY });
  await addOpeningContent(t.a, opened.id, [t.sealedInput('booster', 2), t.cardInput('x')]);
  const booster = t.content(opened.id).find(r => r.itemId === 'booster')!;
  const inner = await openEntry(t.a, booster.id, { quantity: 1, date: DAY });
  await addOpeningContent(t.a, inner.id, [t.cardInput('y')]);
  const back = await resetOpening(t.a, opened.id, 'remove');
  expect(t.rows().map(r => [r.itemId, r.status, r.quantity])).toEqual([['sealed-item', 'active', 2]]);
  expect(back).toMatchObject({ id: box.id, quantity: 2, status: 'active', statusAt: null });
  expect((await t.activeCost()).minor).toBe(2000);
});

test('reset by detaching the content: product cost plus manual prices of the detached content', async () => {
  const t = await instance();
  const box = await openEntry(t.a, (await t.display()).id, { quantity: 1, date: DAY });
  await addOpeningContent(t.a, box.id, [t.sealedInput('booster'), t.cardInput('x'), t.cardInput('y', 2, { purchaseMinor: 70 })]);
  const booster = t.content(box.id).find(r => r.itemId === 'booster')!;
  const inner = await openEntry(t.a, booster.id, { quantity: 1, date: DAY });
  await addOpeningContent(t.a, inner.id, [t.cardInput('z')]);
  await resetOpening(t.a, box.id, 'detach');
  const rows = t.rows();
  expect(rows.filter(r => r.openedFromEntryId === box.id)).toEqual([]);
  expect(rows.find(r => r.itemId === 'x')).toMatchObject({ purchaseMinor: null, openedFromEntryId: null, purchaseManual: false });
  expect(rows.find(r => r.itemId === 'y')).toMatchObject({ purchaseMinor: 70, openedFromEntryId: null });
  // Der gelöste, selbst geöffnete Booster hat keinen Einstand mehr; sein Inhalt folgt ihm.
  expect(rows.find(r => r.itemId === 'z')).toMatchObject({ purchaseMinor: null, openedFromEntryId: inner.id });
  expect(rows.find(r => r.id === box.id)).toMatchObject({ status: 'active', statusAt: null });
  expect((await t.activeCost()).minor).toBe(1000 + 140);
});

test('content and opening respect the account, the opening state and the hourly limit', async () => {
  const t = await instance();
  const box = await openEntry(t.a, (await t.display()).id, { quantity: 1, date: DAY });
  await expect(addOpeningContent(t.b, box.id, [t.cardInput('x')])).rejects.toThrow('NOT_FOUND');
  await expect(distribute(t.b, box.id)).rejects.toThrow('NOT_FOUND');
  await expect(resetOpening(t.b, box.id, 'remove')).rejects.toThrow('NOT_FOUND');
  await expect(openingView(t.b, box.id)).rejects.toThrow('NOT_FOUND');
  const active = await t.display(500);
  await expect(addOpeningContent(t.a, active.id, [t.cardInput('x')])).rejects.toThrow('NOT_OPENED');
  await expect(resetOpening(t.a, active.id, 'detach')).rejects.toThrow('NOT_OPENED');
  await expect(openingView(t.a, active.id)).rejects.toThrow('NOT_OPENED');
  await expect(distribute(t.a, active.id)).rejects.toThrow('NOT_OPENED');
  await expect(resetOpening(t.a, active.id, 'wipe' as 'remove')).rejects.toThrow('INVALID_RESET_MODE');
  vi.stubEnv('ENTRY_LIMIT_PER_HOUR', '3');
  await expect(addOpeningContent(t.a, box.id, [t.cardInput('x'), t.cardInput('y')])).rejects.toThrow('RATE_LIMITED');
  expect(t.content(box.id)).toEqual([]);
});

test('the preview shows the distribution without writing anything', async () => {
  const t = await instance();
  const box = await t.display();
  const before = t.rows();
  const preview = await previewOpening(t.a, box.id, [t.cardInput('x'), t.cardInput('y', 2), t.cardInput('z')], { quantity: 1, date: DAY });
  expect(t.prices(preview.content)).toEqual([['x', 450, 1], ['y', 150, 2], ['z', 250, 1]]);
  expect(preview.opening).toMatchObject({ status: 'opened', purchaseMinor: 1000 });
  expect(t.rows()).toEqual(before);
  // „Inhalt ergänzen“: Vorschau an einer bestehenden Öffnung, ebenfalls ohne Änderung.
  const opened = await openEntry(t.a, box.id, { quantity: 1, date: DAY });
  await addOpeningContent(t.a, opened.id, [t.cardInput('x')]);
  const kept = t.rows();
  expect(t.prices((await previewOpening(t.a, opened.id, [t.cardInput('y', 2), t.cardInput('z')])).content)).toEqual([['x', 450, 1], ['y', 150, 2], ['z', 250, 1]]);
  expect(t.rows()).toEqual(kept);
});

test.each(['hobby', 'collector', 'pro'] as const)('historical weights under %s: prices before owning count only for pro', async profile => {
  const t = await instance(profile);
  const box = await openEntry(t.a, (await t.display()).id, { quantity: 1, date: DAY });
  await addOpeningContent(t.a, box.id, [t.cardInput('x'), t.cardInput('y')]);
  // Der Abruf am 2026-10-01 liegt vor dem Besitzbeginn der Inhalte: bei Hobby und Sammler fehlen beide Preise → gleichmäßig.
  expect(t.prices(t.content(box.id))).toEqual(profile === 'pro' ? [['x', 750, 1], ['y', 250, 1]] : [['x', 500, 1], ['y', 500, 1]]);
});

test('opening with content in one step distributes at once; a failing line leaves the entry unopened', async () => {
  const t = await instance();
  const box = await t.display();
  const opened = await openEntry(t.a, box.id, { quantity: 1, date: DAY }, [t.cardInput('x'), t.cardInput('y', 2), t.cardInput('z')]);
  expect(t.prices(t.content(opened.id))).toEqual([['x', 450, 1], ['y', 150, 2], ['z', 250, 1]]);
  const other = await t.display(700);
  await expect(openEntry(t.a, other.id, { quantity: 1, date: DAY }, [t.cardInput('x'), { ...t.cardInput('y'), variant: 'none' }])).rejects.toThrow('INVALID_VARIANT');
  expect(t.rows().find(r => r.id === other.id)).toMatchObject({ status: 'active' });
});

// Nachbesserung PR #59, high 1: Ein geöffneter Posten wird nur über „Zurücksetzen“ entfernt; „Löschen“ zählte sonst den Einstand doppelt.
test('an opened entry cannot be deleted, only reset; the active cost stays', async () => {
  const t = await instance();
  const box = await openEntry(t.a, (await t.display()).id, { quantity: 1, date: DAY });
  await addOpeningContent(t.a, box.id, [t.sealedInput('booster'), t.cardInput('z', 1, { purchaseMinor: 500 })]);
  const booster = t.content(box.id).find(r => r.itemId === 'booster')!;
  const inner = await openEntry(t.a, booster.id, { quantity: 1, date: DAY });
  await addOpeningContent(t.a, inner.id, [t.cardInput('y')]);
  expect((await t.activeCost()).minor).toBe(1000);
  await expect(deleteEntry(t.a, inner.id)).rejects.toThrow('OPENING_RESET_ONLY');
  await expect(deleteEntry(t.a, box.id)).rejects.toThrow('OPENING_RESET_ONLY');
  expect((await t.activeCost()).minor).toBe(1000);
  expect(t.rows()).toHaveLength(4);
});

// Nachbesserung PR #59, high 2: Geöffneter Inhalt mit Menge > 1 reicht seinen genauen Anteil weiter, bis zu den Blättern.
test('opened content with quantity above one passes its exact share down to the leaves', async () => {
  const t = await instance();
  const box = await openEntry(t.a, (await t.display()).id, { quantity: 1, date: DAY });
  await addOpeningContent(t.a, box.id, [t.sealedInput('booster', 2)]);
  expect(t.prices(t.content(box.id))).toEqual([['booster', 500, 2]]);
  const boosters = await openEntry(t.a, t.content(box.id)[0].id, { quantity: 2, date: DAY }, [t.cardInput('y', 3)]);
  expect(t.prices(t.content(boosters.id))).toEqual([['y', 333, 2], ['y', 334, 1]]);
  await updateEntry(t.a, box.id, { purchaseMinor: 1001 });
  // Sollwert: aktiver Einstand 1.001 Cent; die Booster tragen abgerundet 500 je Stück, ihr Inhalt bekommt alle 1.001.
  expect((await t.activeCost()).minor).toBe(1001);
  expect(t.prices(t.content(boosters.id))).toEqual([['y', 333, 1], ['y', 334, 2]]);
  expect((await openingView(t.a, box.id)).unassignedMinor).toBe(0);
  // Nachtragen an der inneren Öffnung verteilt von oben: der ungerade Cent bleibt im Inhalt.
  await addOpeningContent(t.a, boosters.id, [t.cardInput('z')]);
  expect((await t.activeCost()).minor).toBe(1001);
});

// Codeprüfung 02.11.2026 (high): Ein Preis von Hand tiefer im Baum geht wie ein eingefrorener Verkauf oben vorweg ab.
test('a manual price deeper in the tree is reserved at the top; the active cost stays the top cost', async () => {
  const t = await instance();
  const box = await openEntry(t.a, (await t.display()).id, { quantity: 1, date: DAY });
  await addOpeningContent(t.a, box.id, [t.sealedInput('booster'), t.cardInput('z')]);
  expect(t.prices(t.content(box.id))).toEqual([['booster', 500, 1], ['z', 500, 1]]);
  const inner = await openEntry(t.a, t.content(box.id).find(r => r.itemId === 'booster')!.id, { quantity: 1, date: DAY },
    [t.cardInput('z', 1, { purchaseMinor: 800 }), t.cardInput('y')]);
  // 800 von Hand gehen oben ab: 200 für Booster und Z (je 100), der Booster trägt 100 + 800, innen bleiben 100 für Y.
  expect(t.prices(t.content(box.id))).toEqual([['booster', 900, 1], ['z', 100, 1]]);
  expect(t.prices(t.content(inner.id))).toEqual([['y', 100, 1], ['z', 800, 1]]);
  expect((await t.activeCost()).minor).toBe(1000);
});

// Codeprüfung 02.11.2026 (high): Zusammenführen löscht nie einen Posten mit eigenem Foto (die Zeile fiele per Fremdschlüssel weg).
test('merging rounding twins or a reset opening keeps every entry with a photo', async () => {
  const t = await instance();
  const photo = (entryId: string) => t.db.insert(entryPhoto).values({ entryId, userId: 'a', hash: entryId.padEnd(64, '0').slice(0, 64), bytes: 10, createdAt: new Date().toISOString() }).run();
  const photos = () => t.db.select().from(entryPhoto).where(eq(entryPhoto.userId, 'a')).all().map(r => r.entryId).sort();
  const box = await t.display(1000, 2);
  const opened = await openEntry(t.a, box.id, { quantity: 1, date: DAY }, [t.cardInput('z', 3)]);
  const twin = t.content(opened.id).find(r => r.purchaseMinor === 334)!; photo(twin.id);
  await addOpeningContent(t.a, opened.id, [t.cardInput('z')]);
  expect(photos()).toEqual([twin.id]);
  expect(t.content(opened.id).reduce((sum, r) => sum + r.quantity, 0)).toBe(4);
  expect((await t.activeCost()).minor).toBe(2000);
  // Zurücksetzen: die geöffnete Box mit Foto wird nicht in den aktiven Rest gelegt.
  photo(opened.id);
  const back = await resetOpening(t.a, opened.id, 'remove');
  expect(back.id).toBe(opened.id);
  expect(photos()).toEqual([opened.id]);
  expect(t.rows().map(r => [r.itemId, r.status, r.quantity])).toEqual([['sealed-item', 'active', 1], ['sealed-item', 'active', 1]]);
});

// Codeprüfung 02.11.2026 (medium): Zurücksetzen einer inneren Öffnung verteilt den Baum darüber neu, der ungerade Cent bleibt.
test('resetting an inner opening redistributes the tree above it', async () => {
  const t = await instance();
  const box = await openEntry(t.a, (await t.display()).id, { quantity: 1, date: DAY }, [t.sealedInput('booster', 2)]);
  const boosters = await openEntry(t.a, t.content(box.id)[0].id, { quantity: 2, date: DAY }, [t.cardInput('y', 3)]);
  await updateEntry(t.a, box.id, { purchaseMinor: 1001 });
  expect((await t.activeCost()).minor).toBe(1001);
  await resetOpening(t.a, boosters.id, 'remove');
  expect(t.prices(t.content(box.id))).toEqual([['booster', 500, 1], ['booster', 501, 1]]);
  expect((await t.activeCost()).minor).toBe(1001);
  expect((await openingView(t.a, box.id)).unassignedMinor).toBe(0);
});

// Gegenlesen PR #78 (low): ein Handpreis tief im Baum über dem Einstand zeigt den Hinweis oben.
test('a manual price deep in the tree above the cost flags the top opening', async () => {
  const t = await instance();
  const box = await openEntry(t.a, (await t.display()).id, { quantity: 1, date: DAY }, [t.sealedInput('booster')]);
  await openEntry(t.a, t.content(box.id)[0].id, { quantity: 1, date: DAY }, [t.cardInput('z', 1, { purchaseMinor: 1500 }), t.cardInput('y')]);
  expect((await openingView(t.a, box.id)).manualExceeds).toBe(true);
  expect((await distribute(t.a, box.id)).manualExceeds).toBe(true);
});

// Nachprüfung PR #78 (medium): die abgerundeten Stückpreise einer inneren Öffnung sind kein Handpreis über dem Einstand.
test('rounding at an inner opening with several pieces raises no manual-price hint', async () => {
  const t = await instance();
  const box = await openEntry(t.a, (await t.display()).id, { quantity: 1, date: DAY }, [t.sealedInput('booster', 2)]);
  const boosters = await openEntry(t.a, t.content(box.id)[0].id, { quantity: 2, date: DAY }, [t.cardInput('y', 3)]);
  await updateEntry(t.a, box.id, { purchaseMinor: 1001 });
  const inner = await openingView(t.a, boosters.id);
  expect([inner.opening.purchaseMinor, inner.contentCostMinor]).toEqual([500, 1001]);
  expect(inner.manualExceeds).toBe(false);
  expect((await openingView(t.a, box.id)).manualExceeds).toBe(false);
  // Ein Handpreis darüber meldet an der Wurzel, wie die Verteilung: die innere Öffnung trägt den reservierten Betrag in ihrem Stückpreis.
  await addOpeningContent(t.a, boosters.id, [t.cardInput('z', 1, { purchaseMinor: 1500 })]);
  expect((await openingView(t.a, box.id)).manualExceeds).toBe(true);
  const tree = await distribute(t.a, box.id);
  expect([tree.manualExceeds, tree.nested[0].manualExceeds]).toEqual([true, false]);
  expect((await openingView(t.a, boosters.id)).manualExceeds).toBe(false);
});
