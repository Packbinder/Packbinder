import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { collectionEntry } from '../db/schema/collection';
import { addEntry } from './commands';
import { entryCounts, listEntryRows, salesSummary } from './repo/list';
import { saleResult, sellEntry } from './sale';
import type { EntryInput } from './types';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());

// Spec Verkaufen §2: Erlös = Preis × Stück − Gebühren; Gewinn nur bei gleicher Währung und bekanntem Einstand, nie 0 als Ersatz.
const base = { quantity: 2, purchaseMinor: 250, purchaseCurrency: 'EUR', saleMinor: 400, saleCurrency: 'EUR', saleFeesMinor: 50 };
test('revenue and profit of one sale', () => {
  expect(saleResult(base)).toEqual({ revenueMinor: 750, currency: 'EUR', costMinor: 500, profitMinor: 250 });
  expect(saleResult({ ...base, saleFeesMinor: null })).toEqual({ revenueMinor: 800, currency: 'EUR', costMinor: 500, profitMinor: 300 });
  // Andere Währung: Erlös und Einstand getrennt, kein Gewinn, nie umgerechnet.
  expect(saleResult({ ...base, saleCurrency: 'USD' })).toEqual({ revenueMinor: 750, currency: 'USD', costMinor: 500, profitMinor: null });
  // Ohne Einstand nur der Erlös; ohne Preis weder Erlös noch Gewinn (auch nicht 0).
  expect(saleResult({ ...base, purchaseMinor: null })).toEqual({ revenueMinor: 750, currency: 'EUR', costMinor: null, profitMinor: null });
  expect(saleResult({ ...base, saleMinor: null, saleCurrency: null })).toEqual({ revenueMinor: null, currency: null, costMinor: 500, profitMinor: null });
  // Gebühren über dem Preis ergeben einen Verlust, keinen gekappten Wert.
  expect(saleResult({ ...base, quantity: 1, saleMinor: 100, saleFeesMinor: 300 })).toEqual({ revenueMinor: -200, currency: 'EUR', costMinor: 250, profitMinor: -450 });
});

async function setup() {
  const d = await collectionDb(tmp(), cleanup);
  const add = async (ctx: typeof d.a, input: Partial<EntryInput>) => { const r = await addEntry(ctx, { ...d.input, ...input } as EntryInput, { merge: true }); if (!('entry' in r)) throw new Error('dup'); return r.entry; };
  return { ...d, add };
}

test('summary per currency, total and this year; sales without price or profit are counted, never summed as 0', async () => {
  const t = await setup();
  const sell = async (input: Partial<EntryInput>, date: string, sale: { priceMinor: number | null; currency: string; feesMinor?: number }) =>
    sellEntry(t.a, (await t.add(t.a, { quantity: 1, ...input })).id, 1, { date, ...sale });
  await sell({ purchaseMinor: 100, condition: 'NM' }, '2026-10-20', { priceMinor: 300, currency: 'EUR', feesMinor: 20 });
  await sell({ purchaseMinor: 100, condition: 'EX' }, '2025-12-31', { priceMinor: 150, currency: 'EUR' });
  await sell({ purchaseMinor: 1000, condition: 'GD', purchaseCurrency: 'USD' }, '2026-01-02', { priceMinor: 900, currency: 'USD' });
  await sell({ purchaseMinor: 100, condition: 'LP' }, '2026-03-01', { priceMinor: 500, currency: 'USD' });
  await sell({ purchaseMinor: null, condition: 'PL' }, '2026-03-02', { priceMinor: 500, currency: 'EUR' });
  await sell({ purchaseMinor: 100, condition: 'PO' }, '2026-03-03', { priceMinor: null, currency: 'EUR' });
  // Ein importierter Verkauf ohne Datum zählt in „gesamt“, nicht im Jahr.
  t.db.update(collectionEntry).set({ statusAt: null }).where(eq(collectionEntry.condition, 'EX')).run();
  expect(await salesSummary(t.a, { today: '2026-11-01' })).toEqual({ year: '2026', sales: 6, withoutPrice: 1, withoutProfit: 2,
    byCurrency: {
      EUR: { sales: 3, revenueMinor: 280 + 150 + 500, profitMinor: 180 + 50, profitYearMinor: 180 },
      USD: { sales: 2, revenueMinor: 900 + 500, profitMinor: -100, profitYearMinor: -100 },
    } });
  // Fremde Verkäufe zählen nie; ohne Verkauf keine Währung und kein Gewinn.
  expect(await salesSummary(t.b, { today: '2026-11-01' })).toEqual({ year: '2026', sales: 0, withoutPrice: 0, withoutProfit: 0, byCurrency: {} });
});

test('a currency with sales but without any profit shows no profit instead of 0', async () => {
  const t = await setup();
  const card = await t.add(t.a, { quantity: 1, purchaseMinor: null });
  await sellEntry(t.a, card.id, 1, { date: '2026-10-01', priceMinor: 500, currency: 'EUR' });
  expect((await salesSummary(t.a, { today: '2026-11-01' })).byCurrency).toEqual({ EUR: { sales: 1, revenueMinor: 500, profitMinor: null, profitYearMinor: null } });
});

test('the archive filters sold or opened entries and names revenue and profit per sold entry', async () => {
  const t = await setup();
  const card = await t.add(t.a, { quantity: 3, purchaseMinor: 100 });
  await sellEntry(t.a, card.id, 2, { date: '2026-10-20', priceMinor: 300, currency: 'EUR', feesMinor: 40, platform: 'Cardmarket' });
  const page = async (archiveStatus?: 'sold' | 'opened') => (await listEntryRows(t.a, { kind: 'card', archive: true, archiveStatus })).rows;
  const [sold] = await page('sold');
  expect([sold.status, sold.quantity, sold.statusAt, sold.sale]).toEqual(['sold', 2, '2026-10-20',
    { priceMinor: 300, currency: 'EUR', feesMinor: 40, platform: 'Cardmarket', revenueMinor: 560, costMinor: 200, profitMinor: 360 }]);
  expect(await page('opened')).toEqual([]);
  expect((await page()).map(r => r.status)).toEqual(['sold']);
  expect((await listEntryRows(t.a, { kind: 'card' })).rows.map(r => [r.status, r.quantity, r.sale])).toEqual([['active', 1, null]]);
  expect((await entryCounts(t.a)).archived).toEqual({ opened: 0, sold: 1 });
});
