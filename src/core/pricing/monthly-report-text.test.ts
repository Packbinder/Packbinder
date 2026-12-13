import { createFormatter } from 'next-intl';
import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { setSourceEnabled } from '../settings';
import { collectionEntry } from '../db/schema/collection';
import { collectionSnapshot } from '../db/schema/pricing';
import { setAccountCurrenciesSync } from './currency';
import { monthlyReportText, type MonthlyReportOptions } from './monthly-report-text';
import { monthReview, type MonthMovers, type MonthReview, type Mover } from './review';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());
const TODAY = '2026-11-02';
const OPTS: MonthlyReportOptions = { locale: 'de', reviewUrl: 'http://localhost:3000/de/bestand/rueckblick?monat=2026-10', unsubscribeUrl: 'http://localhost:3000/de/monatsbericht/abmelden?token=T',
  notes: [{ name: 'Cardmarket', day: '2026-10-31' }], discounted: false };
const money = (locale: 'de' | 'en', minor: number, currency: string, signed = false) =>
  createFormatter({ locale, timeZone: 'UTC' }).number(minor / 100, { style: 'currency', currency, signDisplay: signed ? 'exceptZero' : 'auto' });
const noMovers: MonthMovers = { byCurrency: {}, sources: [] };
const value = (patch: Partial<MonthReview['byCurrency'][number]> = {}): MonthReview['byCurrency'][number] =>
  ({ currency: 'EUR', valueMinor: 12345, days: 28, monthDays: 31, changeMinor: 2345, changePercent: 23.45, fallbackOnly: false, changeSensitive: false,
    marketMinor: 12345, marketChangeMinor: 2345, marketChangePercent: 23.45, withFallback: false, ...patch });
const review = (patch: Partial<MonthReview> = {}): MonthReview => ({ month: '2026-10', byCurrency: [value()], newEntries: 0, sales: { sales: 0, withoutPrice: 0, withoutProfit: 0, byCurrency: {} }, sources: [], importedUntil: null, ...patch });
const mover = (patch: Partial<Mover>): Mover => ({ entryId: 'e', itemId: 'i', variant: 'plain', language: 'en', condition: 'NM', gradeCompany: null, quantity: 1, gameId: 'demo-game', kind: 'card',
  nameEn: 'Mover', nameDe: 'Beweger', number: '7', setNameEn: 'Sample', setNameDe: 'Probe', setCode: 'sample', fromMinor: 100, toMinor: 300, changeMinor: 200, percent: 200, source: 'cardmarket', ...patch });

// Spec Monatsbericht §4 Abnahme 2: dieselben Zahlen wie die Seite für ein Konto mit zwei Währungen, einem Verkauf und ohne Vormonat.
test('the numbers equal the review page for two currencies, a sale and no previous month', async () => {
  const d = await collectionDb(tmp(), cleanup);
  await setSourceEnabled(d.a, 'tcgcsv', true); setAccountCurrenciesSync(d.a, ['EUR', 'USD']);
  for (const [day, eur, usd] of [['2026-10-10', 1000, 5000], ['2026-10-11', 3000, 7000]] as const)
    d.db.insert(collectionSnapshot).values({ userId: 'a', day, gameId: 'demo-game', kind: 'card', pieces: 1, piecesWithoutValue: 0, costMinor: 777, costPieces: 1, purchaseFallbackMinor: 0,
      sources: { cardmarket: { market_minor: eur, pieces: 1, purchase_minor: 777, pieces_without_purchase: 0 } }, priceDay: day, recordedAt: `${day}T22:53:00.000Z`, origin: 'job', timezone: 'UTC', hint: [],
      currencies: { USD: { purchase_fallback_minor: 0, cost_minor: 0, cost_pieces: 0, pieces_without_value: 0, sources: { tcgcsv: { market_minor: usd, pieces: 1, purchase_minor: 0, pieces_without_purchase: 1 } }, price_day: day, hint: [] } } }).run();
  d.db.insert(collectionEntry).values({ id: 'sold', userId: 'a', itemId: d.item.id, quantity: 1, language: 'en', variant: 'plain', condition: 'NM', status: 'sold', statusAt: '2026-10-12',
    purchaseMinor: 4321, purchaseCurrency: 'EUR', saleMinor: 9876, saleCurrency: 'EUR', saleFeesMinor: 111, ownedSince: '2026-10-01T10:00:00.000Z', createdAt: 'now', updatedAt: 'now' }).run();
  const page = await monthReview(d.a, '2026-10', { today: TODAY, timezone: 'UTC' });
  const movers: MonthMovers = { byCurrency: { EUR: { top: [mover({ entryId: 'up', changeMinor: 200 })], flop: [mover({ entryId: 'down', nameDe: null, nameEn: 'Loser', fromMinor: 500, toMinor: 400, changeMinor: -100, percent: -20 })] }, USD: { top: [], flop: [] } }, sources: [] };
  for (const locale of ['de', 'en'] as const) {
    const mail = monthlyReportText(page, movers, { ...OPTS, locale });
    for (const part of page.byCurrency) expect(mail.text).toContain(money(locale, part.valueMinor, part.currency));
    expect(page.byCurrency.map(p => [p.currency, p.valueMinor, p.changeMinor])).toEqual([['EUR', 2000, null], ['USD', 6000, null]]);
    expect(mail.text).toContain(locale === 'de' ? 'Veränderung zum Vormonat: kein Vergleich' : 'Change from the previous month: no comparison');
    expect(mail.text).toContain(money(locale, 200, 'EUR', true));
    expect(mail.text).toContain(money(locale, -100, 'EUR', true));
    expect(mail.text).toContain(locale === 'de' ? 'Verkäufe im Monat: 1' : 'Sales in the month: 1');
    expect(mail.text).toContain(locale === 'de' ? `Neue Posten im Monat: ${page.newEntries}` : `New items in the month: ${page.newEntries}`);
    // Nie Einstand, Kaufpreis, Erlös, Gebühren oder Gewinn.
    for (const minor of [777, 4321, 9876, 111, 9876 - 111 - 4321]) for (const currency of ['EUR', 'USD']) expect(mail.text).not.toContain(money(locale, minor, currency));
    expect(mail.text).not.toMatch(/\b0[,.]00\b/);
  }
  const de = monthlyReportText(page, movers, OPTS);
  expect(de.subject).toBe('Packbinder: dein Oktober 2026');
  expect(monthlyReportText(page, movers, { ...OPTS, locale: 'en' }).subject).toBe('Packbinder: your October 2026');
  expect(de.text).toContain('Beweger (Probe · 7)');
  expect(de.text).toContain('Loser (Probe · 7)');
  expect(de.text.indexOf('EUR')).toBeLessThan(de.text.indexOf('USD'));
});

// Spec Monatsbericht §2.3 (Befund 1): Ein Wert nur aus Ersatz steht als „kein Marktwert“ ohne Veränderung; gegen einen Vormonat ohne Marktanteil gibt es keinen Vergleich.
test('a value of the purchase fallback only says “no market value” and a change that reveals the cost is left out', () => {
  const both = monthlyReportText(review({ byCurrency: [value({ valueMinor: 2500, fallbackOnly: true, changeMinor: 500, changePercent: 25, changeSensitive: true, marketMinor: null, marketChangeMinor: null, marketChangePercent: null, withFallback: true })] }), noMovers, OPTS);
  expect(both.text).toContain('Monatswert: kein Marktwert');
  expect(both.text).not.toContain(money('de', 2500, 'EUR'));
  expect(both.text).not.toContain(money('de', 500, 'EUR', true));
  expect(both.text).not.toContain('25');
  expect(both.text).not.toContain('Veränderung zum Vormonat');
  // Probe A aus dem Rückblick: Markt im Monat, Vormonat nur Ersatz: der Marktanteil bleibt, verglichen wird nicht.
  const a = monthlyReportText(review({ byCurrency: [value({ valueMinor: 4000, changeMinor: 1500, changePercent: 60, changeSensitive: true, marketMinor: 4000, marketChangeMinor: null, marketChangePercent: null, withFallback: true })] }), noMovers, OPTS);
  expect(a.text).toContain(money('de', 4000, 'EUR'));
  expect(a.text).not.toContain(money('de', 1500, 'EUR', true));
  expect(a.text).toContain('Veränderung zum Vormonat: kein Vergleich');
  expect(a.text).toContain('Nur Marktwerte, ohne Stücke ohne Marktpreis.');
  // Offen: Betrag und Prozent wie auf der Seite.
  const open = monthlyReportText(review(), noMovers, OPTS);
  const percent = createFormatter({ locale: 'de', timeZone: 'UTC' }).number(0.2345, { style: 'percent', signDisplay: 'exceptZero', maximumFractionDigits: 1 });
  expect(open.text).toContain(`Veränderung zum Vormonat: ${money('de', 2345, 'EUR', true)} (${percent})`);
  // Ohne Prozentbasis nur der Betrag.
  expect(monthlyReportText(review({ byCurrency: [value({ changePercent: null, marketChangePercent: null })] }), noMovers, OPTS).text).toContain(`Veränderung zum Vormonat: ${money('de', 2345, 'EUR', true)}\n`);
});

test('links, sources, discount, import and the empty mover lists', () => {
  const mail = monthlyReportText(review({ importedUntil: '2026-10-20' }), { byCurrency: { EUR: { top: [], flop: [] } }, sources: [] },
    { ...OPTS, discounted: true, notes: [{ name: 'Cardmarket', day: '2026-10-31' }, { name: 'TCGplayer', day: null }] });
  expect(mail.text).toContain(OPTS.reviewUrl);
  expect(mail.text).toContain(OPTS.unsubscribeUrl);
  expect(mail.text).toContain('Preise: Cardmarket, Stand 31.10.2026 · TCGplayer · nach Abschlag');
  expect(mail.text).toContain('Wertverlauf bis 20.10.2026 aus dem Umzug.');
  expect(mail.text).toContain('Gewinner: keine');
  expect(mail.text).toContain('Verlierer: keine');
  // Ohne Marktwert keine Preiszeile; eine Währung braucht keine Überschrift.
  const plain = monthlyReportText(review(), noMovers, { ...OPTS, notes: [] });
  expect(plain.text).not.toContain('Preise:');
  expect(plain.text).not.toMatch(/^EUR$/m);
  expect(plain.text).not.toContain('undefined');
});

// Gegenlesen PR #132 (high): Ein gemischter Monatswert enthält Kaufpreis-Ersatz. Konstant 100 € Marktwert, Ersatz 20 € im September und 42 € im Oktober:
// die Mail nennt nur den Marktanteil (100 €, Veränderung Markt gegen Markt), nie 142 € oder +22 €; in EUR wie in USD.
test('a month mixed of market value and purchase fallback shows only the market part, in EUR and in USD', async () => {
  const d = await collectionDb(tmp(), cleanup);
  await setSourceEnabled(d.a, 'tcgcsv', true); setAccountCurrenciesSync(d.a, ['EUR', 'USD']);
  for (const [day, fallback] of [['2026-09-15', 2000], ['2026-10-15', 4200]] as const)
    d.db.insert(collectionSnapshot).values({ userId: 'a', day, gameId: 'demo-game', kind: 'card', pieces: 2, piecesWithoutValue: 0, costMinor: 9999, costPieces: 2, purchaseFallbackMinor: fallback,
      sources: { cardmarket: { market_minor: 10000, pieces: 1, purchase_minor: 5000, pieces_without_purchase: 0 } }, priceDay: day, recordedAt: `${day}T22:53:00.000Z`, origin: 'job', timezone: 'UTC', hint: [],
      currencies: { USD: { purchase_fallback_minor: fallback, cost_minor: 9999, cost_pieces: 2, pieces_without_value: 0, sources: { tcgcsv: { market_minor: 10000, pieces: 1, purchase_minor: 5000, pieces_without_purchase: 0 } }, price_day: day, hint: [] } } }).run();
  const page = await monthReview(d.a, '2026-10', { today: TODAY, timezone: 'UTC' });
  // Die Seite rechnet weiter mit Ersatz; das ist der Fall aus dem Befund.
  expect(page.byCurrency.map(p => [p.currency, p.valueMinor, p.changeMinor, p.fallbackOnly, p.changeSensitive])).toEqual([['EUR', 14200, 2200, false, false], ['USD', 14200, 2200, false, false]]);
  for (const locale of ['de', 'en'] as const) {
    const { text } = monthlyReportText(page, noMovers, { ...OPTS, locale });
    for (const currency of ['EUR', 'USD']) {
      expect(text).toContain(money(locale, 10000, currency));
      for (const minor of [14200, 2000, 4200, 12000, 9999, 5000]) expect(text).not.toContain(money(locale, minor, currency));
      expect(text).not.toContain(money(locale, 2200, currency, true));
      expect(text).toContain(money(locale, 0, currency, true));
    }
    expect(text).toContain(locale === 'de' ? 'ohne Stücke ohne Marktpreis' : 'without pieces lacking a market price');
  }
});
