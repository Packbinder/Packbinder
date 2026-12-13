import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { collectionEntry } from '../db/schema/collection';
import { collectionValue } from '../pricing/value';
import { addEntry, deleteEntry, updateEntry } from './commands';
import { addOpeningContent, openEntry, resetOpening } from './opening';
import { sellEntry, unsellEntry, updateSale, type SaleInput } from './sale';
import type { Entry, EntryInput } from './types';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

// Spec Verkaufen §1: Verkaufen mit und ohne Teilung, Bearbeiten nur der Verkaufsfelder, Zurücknehmen mit Zusammenführen, Öffnungen mit
// verkauftem Inhalt und die Grenzen der Eingaben.
const DAY = '2026-10-20';
const sale = (extra: Partial<SaleInput> = {}): SaleInput => ({ date: DAY, priceMinor: 400, currency: 'EUR', feesMinor: 50, platform: 'Cardmarket', ...extra });
async function setup() {
  const d = await collectionDb(tmp(), cleanup);
  const add = async (ctx: typeof d.a, input: EntryInput): Promise<Entry> => { const r = await addEntry(ctx, input); if (!('entry' in r)) throw new Error('dup'); return r.entry; };
  const rows = (userId = 'a') => d.db.select().from(collectionEntry).where(eq(collectionEntry.userId, userId)).orderBy(collectionEntry.createdAt, collectionEntry.id).all();
  const saleOf = (r: Entry) => [r.status, r.statusAt, r.quantity, r.purchaseMinor, r.saleMinor, r.saleCurrency, r.saleFeesMinor, r.salePlatform];
  return { ...d, add, rows, saleOf };
}

test('selling all pieces marks the entry sold with price, fees, platform and note', async () => {
  const t = await setup();
  const card = await t.add(t.a, { ...t.input, quantity: 2, purchaseMinor: 250, note: 'alt' });
  const sold = await sellEntry(t.a, card.id, 2, sale({ note: 'an Max' }));
  expect(sold.id).toBe(card.id);
  expect(t.saleOf(sold)).toEqual(['sold', DAY, 2, 250, 400, 'EUR', 50, 'Cardmarket']);
  expect(sold.note).toBe('an Max');
  expect(t.rows()).toHaveLength(1);
});

test('a partial sale splits first: n pieces sold with the fees, the rest stays active at the same unit cost', async () => {
  const t = await setup();
  const card = await t.add(t.a, { ...t.input, quantity: 5, purchaseMinor: 250, note: 'Binder' });
  const sold = await sellEntry(t.a, card.id, 2, sale());
  const [rest, part] = t.rows();
  expect(rest.id).toBe(card.id);
  expect(t.saleOf(rest)).toEqual(['active', null, 3, 250, null, null, null, null]);
  expect(part.id).toBe(sold.id);
  expect(t.saleOf(part)).toEqual(['sold', DAY, 2, 250, 400, 'EUR', 50, 'Cardmarket']);
  // Derselbe Besitz: Merkmale und Besitzbeginn wie der Rest, die Notiz bleibt ohne Angabe.
  expect([part.ownedSince, part.note, part.itemId, part.variant]).toEqual([rest.ownedSince, 'Binder', rest.itemId, rest.variant]);
  // Verkauftes zählt nie in den Bestandswert.
  expect((await collectionValue(t.a)).total.cost.minor).toBe(750);
});

test('a sale without price is allowed and stays unknown; fees and platform are optional', async () => {
  const t = await setup();
  const card = await t.add(t.a, { ...t.input, quantity: 1, purchaseMinor: 100 });
  const sold = await sellEntry(t.a, card.id, 1, { date: DAY, priceMinor: null, currency: 'USD' });
  expect(t.saleOf(sold)).toEqual(['sold', DAY, 1, 100, null, 'USD', null, null]);
});

test('selling checks status, quantity, date, amounts, currency, platform and note', async () => {
  const t = await setup();
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-21T10:00:00Z'));
  const card = await t.add(t.a, { ...t.input, quantity: 2, purchaseMinor: 100 });
  const cases: [number, Partial<SaleInput>, string][] = [
    [0, {}, 'INVALID_QUANTITY'], [3, {}, 'INVALID_QUANTITY'], [1.5, {}, 'INVALID_QUANTITY'],
    [1, { date: '2026-10-23' }, 'INVALID_SALE_DATE'], [1, { date: '20.10.2026' }, 'INVALID_SALE_DATE'], [1, { date: undefined as never }, 'INVALID_SALE_DATE'],
    [1, { priceMinor: -1 }, 'INVALID_SALE_PRICE'], [1, { priceMinor: 10_000_001 }, 'INVALID_SALE_PRICE'], [1, { priceMinor: 1.5 }, 'INVALID_SALE_PRICE'],
    [1, { feesMinor: -1 }, 'INVALID_SALE_FEES'], [1, { feesMinor: 10_000_001 }, 'INVALID_SALE_FEES'],
    [1, { currency: 'GBP' }, 'INVALID_CURRENCY'], [1, { platform: 'x'.repeat(61) }, 'INVALID_PLATFORM'], [1, { note: 'x'.repeat(501) }, 'INVALID_NOTE'],
  ];
  for (const [quantity, extra, code] of cases) await expect(sellEntry(t.a, card.id, quantity, sale(extra)), code).rejects.toThrow(code);
  expect(t.saleOf(t.rows()[0])).toEqual(['active', null, 2, 100, null, null, null, null]);
  // Leere Plattform wird leer gespeichert, Leerzeichen zählen nicht; morgen ist erlaubt (wie beim Kaufdatum).
  const sold = await sellEntry(t.a, card.id, 1, sale({ platform: '  ', date: '2026-10-22' }));
  expect([sold.salePlatform, sold.statusAt]).toEqual([null, '2026-10-22']);
  await expect(sellEntry(t.a, sold.id, 1, sale())).rejects.toThrow('ENTRY_NOT_ACTIVE');
  await expect(sellEntry(t.a, 'missing', 1, sale())).rejects.toThrow('NOT_FOUND');
});

test('update sale changes only sale fields, date and note; a sold entry keeps quantity, purchase and object', async () => {
  const t = await setup();
  const card = await t.add(t.a, { ...t.input, quantity: 1, purchaseMinor: 100, note: 'n' });
  await expect(updateSale(t.a, card.id, sale())).rejects.toThrow('NOT_SOLD');
  const sold = await sellEntry(t.a, card.id, 1, { date: DAY, priceMinor: null, currency: 'EUR' });
  const changed = await updateSale(t.a, sold.id, sale({ date: '2026-10-19', priceMinor: 900, currency: 'USD', feesMinor: null, platform: 'eBay', note: 'nachgetragen' }));
  expect(t.saleOf(changed)).toEqual(['sold', '2026-10-19', 1, 100, 900, 'USD', null, 'eBay']);
  expect(changed.note).toBe('nachgetragen');
  await expect(updateSale(t.a, sold.id, sale({ priceMinor: -5 }))).rejects.toThrow('INVALID_SALE_PRICE');
  // updateEntry: nur die Notiz; Menge, Kaufpreis, Währung, Objekt und übrige Merkmale sind gesperrt, solange der Posten verkauft ist.
  const current = { quantity: 1, language: 'en', condition: 'NM', variant: 'plain', purchaseMinor: 100, purchaseCurrency: 'EUR', purchaseDate: null, folderId: null };
  expect((await updateEntry(t.a, sold.id, { ...current, note: 'nur Notiz' })).note).toBe('nur Notiz');
  for (const patch of [{ quantity: 2 }, { purchaseMinor: 50 }, { purchaseCurrency: 'USD' }, { itemId: 'sealed-item' }, { condition: 'EX' }, { purchaseDate: '2026-01-01' }])
    await expect(updateEntry(t.a, sold.id, { ...current, ...patch }), JSON.stringify(patch)).rejects.toThrow('ENTRY_SOLD');
  expect(t.saleOf(t.rows()[0])).toEqual(['sold', '2026-10-19', 1, 100, 900, 'USD', null, 'eBay']);
});

test('unsell clears the sale and merges the split part back with its twin', async () => {
  const t = await setup();
  const card = await t.add(t.a, { ...t.input, quantity: 5, purchaseMinor: 250 });
  const sold = await sellEntry(t.a, card.id, 2, sale());
  await expect(unsellEntry(t.a, card.id)).rejects.toThrow('NOT_SOLD');
  const back = await unsellEntry(t.a, sold.id);
  expect(back.id).toBe(card.id);
  expect(t.rows().map(t.saleOf)).toEqual([['active', null, 5, 250, null, null, null, null]]);
  // Mit anderer Notiz bleibt der Posten getrennt, wie beim Zurücksetzen einer Öffnung.
  const again = await sellEntry(t.a, card.id, 1, sale({ note: 'anders' }));
  expect((await unsellEntry(t.a, again.id)).id).toBe(again.id);
  expect(t.rows().map(r => [r.status, r.quantity, r.note])).toEqual([['active', 4, ''], ['active', 1, 'anders']]);
});

test('a sold entry in an opening keeps its frozen cost and profit when content is added; reset is refused until the sale is taken back', async () => {
  const t = await setup();
  const box = await t.add(t.a, { itemId: 'sealed-item', quantity: 1, language: 'en', condition: 'sealed', purchaseMinor: 1000 });
  const opening = await openEntry(t.a, box.id, { quantity: 1, date: '2026-10-01' }, [{ ...t.input, quantity: 4 }]);
  const [content] = t.rows().filter(r => r.openedFromEntryId === opening.id);
  expect([content.quantity, content.purchaseMinor]).toEqual([4, 250]);
  const sold = await sellEntry(t.a, content.id, 1, sale());
  await addOpeningContent(t.a, opening.id, [{ ...t.input, quantity: 1, condition: 'EX' }]);
  const after = t.rows().filter(r => r.openedFromEntryId === opening.id);
  const frozen = after.find(r => r.id === sold.id)!;
  expect(t.saleOf(frozen)).toEqual(['sold', DAY, 1, 250, 400, 'EUR', 50, 'Cardmarket']);
  // Verteilt werden 1000 − 250 auf die vier aktiven Stück; der aktive Einstand plus der eingefrorene ergibt den Einstand der Öffnung.
  const active = after.filter(r => r.status === 'active');
  expect(active.reduce((sum, r) => sum + r.purchaseMinor! * r.quantity, 0)).toBe(750);
  expect(active.reduce((sum, r) => sum + r.quantity, 0)).toBe(4);
  for (const mode of ['remove', 'detach'] as const) await expect(resetOpening(t.a, opening.id, mode)).rejects.toThrow('OPENING_HAS_SALES');
  // Zurückgenommen: wieder aktiv, die Öffnung verteilt neu über alle fünf Stück.
  await unsellEntry(t.a, sold.id);
  const back = t.rows().filter(r => r.openedFromEntryId === opening.id);
  expect(back.every(r => r.status === 'active')).toBe(true);
  expect(back.reduce((sum, r) => sum + r.purchaseMinor! * r.quantity, 0)).toBe(1000);
  expect(back.filter(r => r.condition === 'NM').map(r => [r.quantity, r.purchaseMinor])).toEqual([[4, 200]]);
  expect((await resetOpening(t.a, opening.id, 'remove')).status).toBe('active');
});

test('a sold entry deeper in the tree blocks reset of every opening above it', async () => {
  const t = await setup();
  const box = await t.add(t.a, { itemId: 'sealed-item', quantity: 1, language: 'en', condition: 'sealed', purchaseMinor: 1000 });
  const display = await openEntry(t.a, box.id, { quantity: 1, date: '2026-10-01' }, [{ itemId: 'sealed-item', quantity: 1, language: 'en', condition: 'damaged' }]);
  const [booster] = t.rows().filter(r => r.openedFromEntryId === display.id);
  const opened = await openEntry(t.a, booster.id, { quantity: 1, date: '2026-10-02' }, [{ ...t.input, quantity: 2 }]);
  const [card] = t.rows().filter(r => r.openedFromEntryId === opened.id);
  await sellEntry(t.a, card.id, 1, sale());
  await expect(resetOpening(t.a, display.id, 'detach')).rejects.toThrow('OPENING_HAS_SALES');
  await expect(resetOpening(t.a, opened.id, 'remove')).rejects.toThrow('OPENING_HAS_SALES');
  // Löschen des verkauften Postens geht wie bei jedem Posten; danach ist das Zurücksetzen frei.
  await deleteEntry(t.a, t.rows().find(r => r.status === 'sold')!.id);
  expect((await resetOpening(t.a, opened.id, 'remove')).status).toBe('active');
});

// Gegenlesen PR #77, Befund 1: eingefrorene Einstände verkaufter Nachfahren gehen vor jeder Verteilung auf Elternebene ab, so bleibt die
// Summe der Blätter (aktiv, verkauft) gleich dem Einstand der obersten Öffnung, auch nach Nachtragen in jeder Ebene und mit Rundung.
test('a sale deep in the tree is reserved before the parent distributes: the leaves always add up to the top opening', async () => {
  for (const cost of [1000, 1001]) {
    const t = await setup();
    const box = await t.add(t.a, { itemId: 'sealed-item', quantity: 1, language: 'en', condition: 'sealed', purchaseMinor: cost });
    const display = await openEntry(t.a, box.id, { quantity: 1, date: '2026-10-01' }, [{ itemId: 'sealed-item', quantity: 1, language: 'en', condition: 'damaged' }]);
    const [booster] = t.rows().filter(r => r.openedFromEntryId === display.id);
    const opened = await openEntry(t.a, booster.id, { quantity: 1, date: '2026-10-02' }, [{ ...t.input, quantity: 2 }]);
    const leaves = () => { const rows = t.rows(); const inTree = (r: Entry): boolean => r.openedFromEntryId === display.id
      || rows.some(p => p.id === r.openedFromEntryId && inTree(p));
    return rows.filter(r => r.status !== 'opened' && inTree(r)).reduce((sum, r) => sum + r.purchaseMinor! * r.quantity, 0); };
    expect(leaves(), `${cost}: opened`).toBe(cost);
    const [first] = t.rows().filter(r => r.openedFromEntryId === opened.id);
    const sold = await sellEntry(t.a, first.id, 1, sale());
    const frozen = sold.purchaseMinor;
    await addOpeningContent(t.a, display.id, [{ ...t.input, quantity: 2, condition: 'EX' }]);
    expect(leaves(), `${cost}: display`).toBe(cost);
    await addOpeningContent(t.a, opened.id, [{ ...t.input, quantity: 1, condition: 'LP' }]);
    expect(leaves(), `${cost}: booster`).toBe(cost);
    await addOpeningContent(t.a, display.id, [{ ...t.input, quantity: 3, condition: 'GD' }]);
    expect(leaves(), `${cost}: rounding`).toBe(cost);
    expect(t.rows().find(r => r.id === sold.id)!.purchaseMinor).toBe(frozen);
  }
});

test('another account cannot sell, edit or take back a foreign entry', async () => {
  const t = await setup();
  const card = await t.add(t.a, { ...t.input, quantity: 2, purchaseMinor: 100 });
  await expect(sellEntry(t.b, card.id, 1, sale())).rejects.toThrow('NOT_FOUND');
  const sold = await sellEntry(t.a, card.id, 1, sale());
  await expect(updateSale(t.b, sold.id, sale({ priceMinor: 1 }))).rejects.toThrow('NOT_FOUND');
  await expect(unsellEntry(t.b, sold.id)).rejects.toThrow('NOT_FOUND');
  expect(t.rows().map(t.saleOf)).toEqual([['active', null, 1, 100, null, null, null, null], ['sold', DAY, 1, 100, 400, 'EUR', 50, 'Cardmarket']]);
  expect(t.rows('b')).toEqual([]);
});
