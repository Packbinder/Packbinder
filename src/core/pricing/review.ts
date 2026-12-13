import type { UserContext } from '../auth/types';
import { fail, collectionConfig } from '../collection/rules';
import { monthSales, newEntriesInMonth, type MonthSales } from '../collection/repo/list';
import { collectionTransaction } from '../collection/transaction';
import { accountCurrenciesSync } from './currency';
import { calendarDay } from './day';
import { snapshotMonths } from './repo/snapshots';
import { moverEntries } from './repo/values';
import { marketCompareSync } from './value';
import { snapshotSeries, type SnapshotDay, type SnapshotDayPart } from './snapshot';

// Monatsrückblick (Spec Rückblick §4): Zahlen aus den Tagesständen, je Kontowährung; ein fehlender Monat ist nie 0.
export type MonthValue = { currency: string; valueMinor: number; days: number; monthDays: number; changeMinor: number | null; changePercent: number | null; /** Kein Tag mit Marktanteil: der Wert ist der Kaufpreis-Ersatz, im Privatmodus verdeckt. */ fallbackOnly: boolean; /** Veränderung und Prozent verraten den Einstand: einer der beiden Monate besteht nur aus Ersatz. */ changeSensitive: boolean;
  /** Nur der Marktanteil (Monatsbericht, Spec Monatsbericht §2.3): Mittel der Marktanteile derselben Tage, ohne Kaufpreis-Ersatz; `null` ohne Marktanteil. */ marketMinor: number | null;
  /** Marktanteil gegen Marktanteil des Vormonats; `null` ohne beide. */ marketChangeMinor: number | null; marketChangePercent: number | null;
  /** Ein Tag des Monats oder Vormonats enthält Kaufpreis-Ersatz: Stücke ohne Marktpreis fehlen im Marktanteil. */ withFallback: boolean };
// `importedUntil`: letzter Tag des Monats mit übernommenem Wertverlauf (Spec Karten §3), für die Fußzeile; sonst `null`.
export type MonthReview = { month: string; byCurrency: MonthValue[]; newEntries: number; sales: MonthSales; sources: { source: string; currency: string; priceDay: string | null }[]; importedUntil: string | null };

const previous = (month: string) => {
  const [year, number] = month.split('-').map(Number);
  return number === 1 ? `${year - 1}-12` : `${year}-${String(number - 1).padStart(2, '0')}`;
};
const daysIn = (month: string) => { const [year, number] = month.split('-').map(Number); return new Date(Date.UTC(year, number, 0)).getUTCDate(); };
/** Standard der Auswahl: der letzte abgeschlossene Monat. */
export const defaultReviewMonth = (today: string) => previous(today.slice(0, 7));
/** JJJJ-MM ab 1970: früher gibt es keine Tagesstände, und `snapshotSeries` lehnt ältere Tage ab. */
export function validMonth(month: string): boolean { return /^\d{4}-(0[1-9]|1[0-2])$/.test(month) && month >= '1970-01'; }
/** Monate mit Tagesständen, neueste zuerst. */
export async function reviewMonths(ctx: UserContext): Promise<string[]> { return snapshotMonths(ctx); }

const part = (day: SnapshotDay, currency: string): SnapshotDayPart | undefined => (currency === 'EUR' ? day : day.currencies[currency]);
const mean = (days: SnapshotDay[], currency: string): { valueMinor: number; days: number } | null => {
  const values = days.flatMap(day => { const value = part(day, currency)?.valueMinor; return value === null || value === undefined ? [] : [value]; });
  return values.length ? { valueMinor: Math.round(values.reduce((sum, v) => sum + v, 0) / values.length), days: values.length } : null;
};
/** Mittel der Marktanteile über dieselben Tage wie `mean` (Tage mit Wert); `null`, wenn kein Tag einen Marktanteil hat. */
const marketSum = (shown: SnapshotDayPart) => Object.values(shown.market).reduce((sum, p) => sum + p.minor, 0);
const marketMean = (days: SnapshotDay[], currency: string): number | null => {
  const shown = days.flatMap(day => { const p = part(day, currency); return p && p.valueMinor !== null ? [p] : []; });
  return shown.some(p => Object.keys(p.market).length > 0) ? Math.round(shown.reduce((sum, p) => sum + marketSum(p), 0) / shown.length) : null;
};

/** Zahlen eines Monats; `today` begrenzt den laufenden Monat, `timezone` gilt für den Besitzbeginn (Standard: die der Instanz). */
export async function monthReview(ctx: UserContext, month: string, opts: { today: string; timezone?: string }): Promise<MonthReview> {
  if (!validMonth(month)) fail('INVALID_DATE');
  const before = previous(month);
  const series = await snapshotSeries(ctx, { from: `${before}-01`, to: `${month}-${String(daysIn(month)).padStart(2, '0')}` });
  const current = series.filter(day => day.day.startsWith(`${month}-`)); const earlier = series.filter(day => day.day.startsWith(`${before}-`));
  const monthDays = opts.today.startsWith(`${month}-`) ? Number(opts.today.slice(8)) : daysIn(month);
  const byCurrency = accountCurrenciesSync(ctx).flatMap((currency): MonthValue[] => {
    const value = mean(current, currency); if (!value) return [];
    const compare = mean(earlier, currency);
    const changeMinor = compare ? value.valueMinor - compare.valueMinor : null;
    const onlyFallback = (days: SnapshotDay[]) => !days.some(day => Object.keys(part(day, currency)?.market ?? {}).length > 0);
    const fallbackOnly = onlyFallback(current);
    // Eine Veränderung gegen einen Monat ganz aus Ersatz verrät den Einstand, auch wenn der andere Monat einen Marktwert hat.
    const changeSensitive = !!compare && (fallbackOnly || onlyFallback(earlier));
    const marketMinor = marketMean(current, currency); const marketBefore = compare ? marketMean(earlier, currency) : null;
    const marketChangeMinor = marketMinor !== null && marketBefore !== null ? marketMinor - marketBefore : null;
    const withFallback = [...current, ...earlier].some(day => { const p = part(day, currency); return !!p && p.valueMinor !== null && p.purchaseFallbackMinor > 0; });
    return [{ currency, ...value, monthDays, changeMinor, changePercent: compare && compare.valueMinor > 0 ? changeMinor! / compare.valueMinor * 100 : null, fallbackOnly, changeSensitive,
      marketMinor, marketChangeMinor, marketChangePercent: marketChangeMinor !== null && marketBefore! > 0 ? marketChangeMinor / marketBefore! * 100 : null, withFallback }];
  });
  // Jüngster Datenstand je Quelle für die Fußzeile; Namen stehen nie am Wert (Spec Preise §7.7b).
  const sources = new Map<string, MonthReview['sources'][number]>();
  for (const day of current) for (const { currency } of byCurrency) {
    const shown = part(day, currency);
    for (const source of Object.keys(shown?.market ?? {})) sources.set(`${source}\t${currency}`, { source, currency, priceDay: shown!.priceDay });
  }
  const importedUntil = current.filter(day => day.imported).at(-1)?.day ?? null;
  return { month, byCurrency, newEntries: newEntriesInMonth(ctx, month, opts.timezone ?? collectionConfig().timezone), sales: monthSales(ctx, month), sources: [...sources.values()], importedUntil };
}

export type Mover = Omit<ReturnType<typeof moverEntries>[number], 'ownedSince'> & { fromMinor: number; toMinor: number; changeMinor: number; percent: number; source: string };
export type MonthMovers = { byCurrency: Record<string, { top: Mover[]; flop: Mover[] }>; sources: MonthReview['sources'] };
const SHOWN = 3;
/**
 * Top und Flop eines Monats (Spec Rückblick §4): aktive Posten, die am Monatsanfang schon im Besitz waren und an beiden Tagen einen Preis derselben Quelle haben.
 * Einmal je Seitenaufruf, gebündelt in einer Transaktion und einer Lesesitzung je Preisdatei; im laufenden Monat bis heute.
 */
export async function monthMovers(ctx: UserContext, month: string, opts: { today: string; timezone?: string }): Promise<MonthMovers> {
  if (!validMonth(month)) fail('INVALID_DATE');
  const timezone = opts.timezone ?? collectionConfig().timezone;
  const from = `${month}-01`; const last = `${month}-${String(daysIn(month)).padStart(2, '0')}`; const to = opts.today < last ? opts.today : last;
  return collectionTransaction(ctx, scoped => {
    const rows = from <= to ? moverEntries(scoped).filter(row => calendarDay(new Date(row.ownedSince), timezone) <= from) : [];
    const result: MonthMovers = { byCurrency: {}, sources: [] };
    for (const currency of accountCurrenciesSync(scoped)) {
      const compared = marketCompareSync(scoped, { from, to, currency, rows });
      const movers = rows.flatMap((row, n): Mover[] => {
        const compare = compared[n]; if (!compare) return [];
        const { ownedSince: _since, ...rest } = row; void _since;
        const changeMinor = (compare.toMinor - compare.fromMinor) * row.quantity;
        return changeMinor === 0 ? [] : [{ ...rest, fromMinor: compare.fromMinor, toMinor: compare.toMinor, changeMinor, percent: compare.fromMinor > 0 ? (compare.toMinor - compare.fromMinor) / compare.fromMinor * 100 : 0, source: compare.source }];
      });
      const order = (a: Mover, b: Mover) => Math.abs(b.changeMinor) - Math.abs(a.changeMinor) || a.entryId.localeCompare(b.entryId);
      const top = movers.filter(m => m.changeMinor > 0).sort(order).slice(0, SHOWN); const flop = movers.filter(m => m.changeMinor < 0).sort(order).slice(0, SHOWN);
      result.byCurrency[currency] = { top, flop };
      for (const source of new Set([...top, ...flop].map(m => m.source))) result.sources.push({ source, currency, priceDay: compared.find(c => c?.source === source)?.priceDay ?? null });
    }
    return result;
  });
}
