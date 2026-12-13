import type { ChartPoint } from '@/components/app/collection-chart';
import type { Attribution, Totals } from '@/components/app/value';
import { fail } from '@/core/collection/rules';
import type { EntryInput } from '@/core/collection/types';
import type { SaleInput } from '@/core/collection/sale';
import type { SnapshotDay, SnapshotDayPart } from '@/core/pricing/snapshot';
import { BASE_CURRENCY } from '@/core/pricing/currency';
import { sourceModules } from '@/core/modules/sources';
import { emptyTotals, type CurrencySummary, type ValuedEntry, type ValueSummary, type ValueTotals } from '@/core/pricing/value';
import type { ItemPriceHistory } from '@/core/pricing/visibility';
import { hasHistoryData } from '@/components/app/price-history-points';

// Anzeige-Modelle aus den Kern-Summen (Spec §7.1, §8.2, §8.4). Rechnet nichts neu, ordnet nur zu: Richtwert = Marktwert +
// Kaufpreis-Ersatz; ohne bewertetes Stück „kein Wert“ (null), nie 0 €.

/**
 * Datenstand am Wert nur, wenn er auffällt (Spec Preise §7.7b): älter als ein Tag, Abruf gescheitert oder zu alt; sonst steht er nur in
 * der Fußzeile. Ohne `today` (Tests, Entwürfe) gilt jeder Stand als auffällig.
 */
export function notableDay(day: string | null, hints: readonly string[], today?: string): string | null {
  if (!day) return null;
  if (today === undefined || hints.some(h => h === 'fetch-failed' || h === 'stale')) return day;
  return Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`) > 86_400_000 ? day : null;
}

export function toTotals(value: ValueTotals | undefined, currency: string = BASE_CURRENCY, today?: string): Totals {
  const v = value ?? emptyTotals();
  const market = Object.values(v.market);
  const marketMinor = market.reduce((sum, part) => sum + part.minor, 0);
  const valued = market.reduce((sum, part) => sum + part.pieces, 0) + v.purchaseFallback.pieces;
  return {
    valueMinor: valued > 0 ? marketMinor + v.purchaseFallback.minor : null, marketMinor, fallbackMinor: v.purchaseFallback.minor,
    fallbackPieces: v.purchaseFallback.pieces, withoutValue: v.withoutValue.pieces,
    costMinor: v.cost.pieces > 0 ? v.cost.minor : null, differenceMinor: v.difference.comparablePieces > 0 ? v.difference.minor : null,
    comparablePieces: v.difference.comparablePieces, pieces: valued + v.withoutValue.pieces, priceDay: v.priceDay, hints: v.hints, heldPieces: v.heldPieces, currency,
    notableDay: notableDay(v.priceDay, v.hints, today),
  };
}

/** Summen je Kontowährung in deren Reihenfolge (Plan Preise T4.7a); eine nicht angebotene Währung fehlt, nie addiert. */
export function currencyTotals(value: ValueSummary, currencies: readonly string[], part: (summary: CurrencySummary) => ValueTotals | undefined = s => s.total, today?: string): Totals[] {
  return currencies.filter(c => value.byCurrency[c]).map(c => toTotals(part(value.byCurrency[c]), c, today));
}

/** Quelle eines sichtbaren Marktwerts für die Fußzeile (Spec Preise §7.7b): Name, Pflichtangabe, Währung und jüngster Stand. */
export type PriceSourceNote = { id: string; name: string; currency: string; attribution: Attribution; day: string | null };
/**
 * Fußzeile einer Seite: je Quelle, deren Marktwert auf der Seite zu sehen ist, ein Eintrag, in der Reihenfolge des ersten Auftretens;
 * Werte ohne Quelle (Kaufpreis-Ersatz, kein Wert) zählen nicht. Unbekannte Quellen fehlen.
 */
export function priceSourceNotes(values: Iterable<{ source: string | null; currency: string; priceDay: string | null }>): PriceSourceNote[] {
  const notes = new Map<string, PriceSourceNote>();
  for (const { source, currency, priceDay } of values) {
    if (!source) continue;
    const known = notes.get(source);
    if (known) { if (priceDay && (!known.day || priceDay > known.day)) known.day = priceDay; continue; }
    const spec = sourceModules().find(s => s.id === source); if (!spec) continue;
    notes.set(source, { id: source, name: spec.name ?? source, currency, attribution: spec.attribution, day: priceDay });
  }
  return [...notes.values()];
}

/**
 * Punkte des Graphen in einer Währung: nur Tage mit Stand; ein fehlender Tag bleibt eine Lücke, ein unbekannter Einstand `null`
 * (Spec §7.2a, §8.4). EUR steht in den Feldern des Tages, jede weitere Währung in `currencies`; ein Tag ohne ihren Anteil ist eine Lücke.
 */
export function chartPoints(days: SnapshotDay[], currency: string = BASE_CURRENCY): ChartPoint[] {
  const parts = days.flatMap((d): (SnapshotDayPart & { day: string })[] => {
    const part = currency === BASE_CURRENCY ? d : d.currencies[currency];
    return part ? [{ ...part, day: d.day }] : [];
  });
  return parts.filter(d => d.costMinor !== null).map(d => {
    const parts = Object.values(d.market);
    return {
      day: d.day, valueMinor: d.valueMinor, marketMinor: parts.length ? parts.reduce((sum, p) => sum + p.minor, 0) : null,
      fallbackMinor: d.purchaseFallbackMinor > 0 ? d.purchaseFallbackMinor : null, costMinor: d.costKnown ? d.costMinor : null, withoutValue: d.piecesWithoutValue,
      sourceOff: d.hints.includes('source-off'), priceDay: d.priceDay,
    };
  });
}

/** Betrag aus einem Eingabefeld („12,50“ oder „12.50“) in Cent; leer heißt: kein Kaufpreis. */
export function parseMoney(text: string, code = 'INVALID_PRICE'): number | null {
  const value = text.trim();
  if (!value) return null;
  const match = /^(\d{1,7})(?:[.,](\d{1,2}))?$/.exec(value);
  if (!match) fail(code);
  return Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
}

/** Änderungen aus dem Formular „Posten bearbeiten“: nur die Merkmale, nie das Objekt; leer heißt „keiner“. */
export function entryPatch(form: FormData): Partial<EntryInput> {
  const text = (key: string) => { const v = form.get(key); return typeof v === 'string' ? v : ''; };
  const raw = text('quantity').trim();
  const patch: Partial<EntryInput> = {
    quantity: /^\d+$/.test(raw) ? Number(raw) : Number.NaN, language: text('language'), condition: text('condition'),
    purchaseMinor: parseMoney(text('purchasePrice')), purchaseDate: text('purchaseDate') || null, folderId: text('folderId') || null, note: text('note'),
  };
  if (form.has('variant')) patch.variant = text('variant');
  // Umstellen der Kaufpreis-Währung ohne Umrechnung; ohne Feld bleibt sie.
  if (text('purchaseCurrency')) patch.purchaseCurrency = text('purchaseCurrency');
  // Grading nur an Karten (Spec Grading §3); „Nicht gegradet“ heißt roh, auch wenn in Note oder Zertifikat noch etwas steht.
  if (form.has('gradeCompany')) {
    const company = text('gradeCompany');
    Object.assign(patch, { gradeCompany: company || null, gradeLabel: company ? text('gradeLabel') || null : null, gradeCert: company ? text('gradeCert') || null : null });
  }
  return patch;
}

/** Verkaufsfelder aus den Dialogen „Verkaufen“ und „Verkauf bearbeiten“ (Spec Verkaufen §1); leere Beträge heißen unbekannt bzw. keine Gebühren. */
export function saleFromForm(form: FormData): SaleInput {
  const text = (key: string) => { const v = form.get(key); return typeof v === 'string' ? v : ''; };
  return { date: text('saleDate'), priceMinor: parseMoney(text('salePrice'), 'INVALID_SALE_PRICE'), currency: text('saleCurrency'),
    feesMinor: parseMoney(text('saleFees'), 'INVALID_SALE_FEES'), platform: text('salePlatform'), ...(form.has('note') && { note: text('note') }) };
}

/** Marktwerte einer Bestandssumme in den angezeigten Währungen als Einträge der Fußzeile (Spec Preise §7.7b). */
export function marketNotes(value: ValueSummary, currencies: readonly string[], keep: (entry: ValuedEntry) => boolean = () => true): PriceSourceNote[] {
  return priceSourceNotes(currencies.flatMap(currency => (value.byCurrency[currency]?.entries ?? []).filter(e => e.basis === 'market' && keep(e))
    .map(e => ({ source: e.source, currency, priceDay: e.priceDay }))));
}

/** Quellen sichtbarer Verläufe (nur Reihen mit Daten) mit ihrem letzten erfolgreichen Abruf. */
export function historyNotes(histories: (Pick<ItemPriceHistory, 'series'> | null | undefined)[]): { source: string; currency: string; priceDay: string | null }[] {
  return histories.filter(h => hasHistoryData(h)).flatMap(h => h!.series.filter(s => hasHistoryData({ series: [s] }))
    .map(s => ({ source: s.source, currency: s.currency, priceDay: s.okDays.at(-1) ?? null })));
}
