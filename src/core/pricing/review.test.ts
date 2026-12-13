import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { catalogGame } from '../db/schema/catalog';
import { collectionEntry } from '../db/schema/collection';
import { collectionSnapshot } from '../db/schema/pricing';
import { setSourceEnabled } from '../settings';
import { setAccountCurrenciesSync } from './currency';
import { defaultReviewMonth, monthReview, reviewMonths, validMonth } from './review';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());
const TODAY = '2026-11-02';
type Db = Awaited<ReturnType<typeof collectionDb>>['db'];

// Spec Rückblick §4: Monatswert = Mittel der Tageswerte; fester Tag, nie der heutige.
function stand(db: Db, userId: string, day: string, marketMinor: number, extra: { kind?: 'card' | 'sealed'; usd?: number } = {}) {
  db.insert(collectionSnapshot).values({ userId, day, gameId: 'demo-game', kind: extra.kind ?? 'card', pieces: 1, piecesWithoutValue: 0, costMinor: 100, costPieces: 1, purchaseFallbackMinor: 0,
    sources: { cardmarket: { market_minor: marketMinor, pieces: 1, purchase_minor: 100, pieces_without_purchase: 0 } }, priceDay: day, recordedAt: `${day}T22:53:00.000Z`, origin: 'job', timezone: 'Europe/Berlin', hint: [],
    currencies: extra.usd === undefined ? null : { USD: { purchase_fallback_minor: 0, cost_minor: 0, cost_pieces: 0, pieces_without_value: 0, sources: { tcgcsv: { market_minor: extra.usd, pieces: 1, purchase_minor: 0, pieces_without_purchase: 1 } }, price_day: day, hint: [] } } }).run();
}
const entry = (db: Db, id: string, item: string, patch: Partial<typeof collectionEntry.$inferInsert>) => db.insert(collectionEntry).values({ id, userId: 'a', itemId: item, quantity: 1, language: 'en', variant: 'plain', condition: 'NM', createdAt: 'now', updatedAt: 'now', ...patch }).run();

test('the month value is the mean of its day values, gaps do not count as 0, the note names N of M', async () => {
  const d = await collectionDb(tmp(), cleanup);
  stand(d.db, 'a', '2026-10-01', 1000); stand(d.db, 'a', '2026-10-02', 2000); stand(d.db, 'a', '2026-10-31', 3000);
  // Karten und Sealed eines Tages gehören zu einem Tageswert.
  stand(d.db, 'a', '2026-10-31', 1000, { kind: 'sealed' });
  const review = await monthReview(d.a, '2026-10', { today: TODAY });
  expect(review.byCurrency).toEqual([{ currency: 'EUR', valueMinor: 2333, days: 3, monthDays: 31, changeMinor: null, changePercent: null, fallbackOnly: false, changeSensitive: false,
    marketMinor: 2333, marketChangeMinor: null, marketChangePercent: null, withFallback: false }]);
});

test('compared to the previous month: amount and percent; without a previous month no comparison, a month without a stand does not appear', async () => {
  const d = await collectionDb(tmp(), cleanup);
  stand(d.db, 'a', '2026-09-15', 1000); stand(d.db, 'a', '2026-10-15', 1500);
  expect((await monthReview(d.a, '2026-10', { today: TODAY })).byCurrency[0]).toMatchObject({ valueMinor: 1500, changeMinor: 500, changePercent: 50 });
  expect((await monthReview(d.a, '2026-09', { today: TODAY })).byCurrency[0]).toMatchObject({ valueMinor: 1000, changeMinor: null, changePercent: null });
  expect((await monthReview(d.a, '2026-08', { today: TODAY })).byCurrency).toEqual([]);
  expect(await reviewMonths(d.a)).toEqual(['2026-10', '2026-09']);
  // Ein abgeschaltetes Spiel zählt nicht.
  d.db.update(catalogGame).set({ enabled: false }).where(eq(catalogGame.id, 'demo-game')).run();
  expect((await monthReview(d.a, '2026-10', { today: TODAY })).byCurrency).toEqual([]);
  expect(await reviewMonths(d.a)).toEqual([]);
});

test('two currencies stay apart and are never added', async () => {
  const d = await collectionDb(tmp(), cleanup);
  await setSourceEnabled(d.a, 'tcgcsv', true); setAccountCurrenciesSync(d.a, ['EUR', 'USD']);
  stand(d.db, 'a', '2026-09-10', 100, { usd: 1000 }); stand(d.db, 'a', '2026-10-10', 200); stand(d.db, 'a', '2026-10-11', 400, { usd: 2000 });
  const review = await monthReview(d.a, '2026-10', { today: TODAY });
  expect(review.byCurrency).toEqual([
    { currency: 'EUR', valueMinor: 300, days: 2, monthDays: 31, changeMinor: 200, changePercent: 200, fallbackOnly: false, changeSensitive: false, marketMinor: 300, marketChangeMinor: 200, marketChangePercent: 200, withFallback: false },
    { currency: 'USD', valueMinor: 2000, days: 1, monthDays: 31, changeMinor: 1000, changePercent: 100, fallbackOnly: false, changeSensitive: false, marketMinor: 2000, marketChangeMinor: 1000, marketChangePercent: 100, withFallback: false },
  ]);
  expect(review.sources).toEqual(expect.arrayContaining([{ source: 'cardmarket', currency: 'EUR', priceDay: '2026-10-11' }, { source: 'tcgcsv', currency: 'USD', priceDay: '2026-10-11' }]));
});

test('the running month counts up to today; the default is the last finished month', async () => {
  const d = await collectionDb(tmp(), cleanup);
  stand(d.db, 'a', '2026-11-01', 100);
  expect((await monthReview(d.a, '2026-11', { today: TODAY })).byCurrency[0]).toMatchObject({ days: 1, monthDays: 2 });
  expect(defaultReviewMonth('2026-11-02')).toBe('2026-10');
  expect(defaultReviewMonth('2026-01-31')).toBe('2025-12');
  await expect(monthReview(d.a, 'nonsense', { today: TODAY })).rejects.toThrow('INVALID_DATE');
  await expect(monthReview(d.a, '2026-13', { today: TODAY })).rejects.toThrow('INVALID_DATE');
});

test('new entries by owned_since in the time zone of the instance, without an amount', async () => {
  const d = await collectionDb(tmp(), cleanup);
  entry(d.db, 'in', d.item.id, { ownedSince: '2026-10-05T10:00:00.000Z', quantity: 3 });
  // 31.10. 23:30 UTC ist in Berlin schon der 1.11.
  entry(d.db, 'late', d.item.id, { ownedSince: '2026-10-31T23:30:00.000Z' });
  // 30.09. 22:30 UTC ist in Berlin schon der 1.10.
  entry(d.db, 'early', d.item.id, { ownedSince: '2026-09-30T22:30:00.000Z' });
  entry(d.db, 'sold', d.item.id, { ownedSince: '2026-10-06T10:00:00.000Z', status: 'sold', statusAt: '2026-10-07' });
  expect((await monthReview(d.a, '2026-10', { today: TODAY, timezone: 'Europe/Berlin' })).newEntries).toBe(2);
  expect((await monthReview(d.b, '2026-10', { today: TODAY, timezone: 'Europe/Berlin' })).newEntries).toBe(0);
});

test('sales of the month: count and profit per currency, profit only with the same currency, nothing from other months or accounts', async () => {
  const d = await collectionDb(tmp(), cleanup);
  const sold = (id: string, day: string, patch: Partial<typeof collectionEntry.$inferInsert> = {}) => entry(d.db, id, d.item.id, { status: 'sold', statusAt: day, quantity: 2, purchaseMinor: 100, purchaseCurrency: 'EUR', saleMinor: 300, saleCurrency: 'EUR', saleFeesMinor: 50, ...patch });
  sold('one', '2026-10-01');
  sold('two', '2026-10-31', { saleMinor: 200, saleFeesMinor: 0 });
  sold('other-month', '2026-11-01');
  sold('usd', '2026-10-10', { saleCurrency: 'USD' });
  sold('unknown', '2026-10-11', { saleMinor: null, saleCurrency: null, saleFeesMinor: null });
  const { sales } = await monthReview(d.a, '2026-10', { today: TODAY });
  expect(sales).toEqual({ sales: 4, withoutPrice: 1, withoutProfit: 1, byCurrency: {
    // 2 × 3 € − 0,50 € − 2 € = 3,50 €; 2 × 2 € − 2 € = 2 €.
    EUR: { sales: 2, revenueMinor: 950, profitMinor: 550 },
    USD: { sales: 1, revenueMinor: 550, profitMinor: null },
  } });
  expect((await monthReview(d.b, '2026-10', { today: TODAY })).sales).toEqual({ sales: 0, withoutPrice: 0, withoutProfit: 0, byCurrency: {} });
});

test('a month before 1970 is not a month: the page falls back instead of failing', async () => {
  const d = await collectionDb(tmp(), cleanup);
  for (const month of ['0000-01', '0001-01', '1969-12']) {
    expect(validMonth(month)).toBe(false);
    await expect(monthReview(d.a, month, { today: TODAY })).rejects.toThrow('INVALID_DATE');
  }
  expect(validMonth('1970-01')).toBe(true);
  expect((await monthReview(d.a, '1970-01', { today: TODAY })).byCurrency).toEqual([]);
});

// Gegenlesen #80: Ein Monatswert ohne jeden Marktanteil ist der Einstand; der Privatmodus verdeckt ihn dann.
test('a month made of the purchase fallback only says so', async () => {
  const d = await collectionDb(tmp(), cleanup);
  d.db.insert(collectionSnapshot).values({ userId: 'a', day: '2026-10-05', gameId: 'demo-game', kind: 'sealed', pieces: 1, piecesWithoutValue: 0, costMinor: 500, costPieces: 1, purchaseFallbackMinor: 500, sources: {}, priceDay: null, recordedAt: '2026-10-05T22:53:00.000Z', origin: 'job', timezone: 'UTC', hint: [] }).run();
  expect((await monthReview(d.a, '2026-10', { today: TODAY })).byCurrency[0]).toMatchObject({ valueMinor: 500, fallbackOnly: true });
  stand(d.db, 'a', '2026-10-06', 700);
  expect((await monthReview(d.a, '2026-10', { today: TODAY })).byCurrency[0]).toMatchObject({ fallbackOnly: false });
});

// Nachprüfung #80: Eine Veränderung gegen einen Monat ganz aus Ersatz verrät den Einstand, auch wenn der andere Monat einen Marktwert hat. Beide Proben aus dem Bericht.
test('the change is covered as soon as one of the two months is made of the purchase fallback only', async () => {
  const d = await collectionDb(tmp(), cleanup);
  const fallback = (userId: string, day: string, minor: number) => d.db.insert(collectionSnapshot).values({ userId, day, gameId: 'demo-game', kind: 'sealed', pieces: 1, piecesWithoutValue: 0, costMinor: minor, costPieces: 1, purchaseFallbackMinor: minor, sources: {}, priceDay: null, recordedAt: 'now', origin: 'job', timezone: 'UTC', hint: [] }).run();
  // Probe A: Vormonat 25,00 € Ersatz, Monat 40,00 € Markt; aus Wert und Veränderung folgte sonst 25,00 €.
  fallback('a', '2026-09-15', 2500); stand(d.db, 'a', '2026-10-15', 4000);
  expect((await monthReview(d.a, '2026-10', { today: TODAY })).byCurrency[0]).toMatchObject({ valueMinor: 4000, changeMinor: 1500, fallbackOnly: false, changeSensitive: true });
  // Probe B: Vormonat 20,00 € Markt, Monat 25,00 € Ersatz; das Prozent und der sichtbare Vormonat ergäben 25,00 €.
  stand(d.db, 'b', '2026-09-15', 2000); fallback('b', '2026-10-15', 2500);
  expect((await monthReview(d.b, '2026-10', { today: TODAY })).byCurrency[0]).toMatchObject({ valueMinor: 2500, changePercent: 25, fallbackOnly: true, changeSensitive: true });
  // Beide Monate mit Markt: offen. Ohne Vormonat gibt es keine Veränderung zu verdecken.
  stand(d.db, 'c', '2026-09-15', 2000); stand(d.db, 'c', '2026-10-15', 2500);
  expect((await monthReview(d.c, '2026-10', { today: TODAY })).byCurrency[0]).toMatchObject({ changeMinor: 500, changeSensitive: false });
  // Marktanteil (Monatsbericht): ein Monat nur aus Ersatz hat keinen, ein Vergleich gegen ihn gibt es dann nicht.
  expect((await monthReview(d.a, '2026-10', { today: TODAY })).byCurrency[0]).toMatchObject({ marketMinor: 4000, marketChangeMinor: null, withFallback: true });
  expect((await monthReview(d.b, '2026-10', { today: TODAY })).byCurrency[0]).toMatchObject({ marketMinor: null, marketChangeMinor: null, withFallback: true });
  expect((await monthReview(d.c, '2026-10', { today: TODAY })).byCurrency[0]).toMatchObject({ marketMinor: 2500, marketChangeMinor: 500, marketChangePercent: 25, withFallback: false });
  expect((await monthReview(d.c, '2026-09', { today: TODAY })).byCurrency[0]).toMatchObject({ changeMinor: null, changeSensitive: false });
});
