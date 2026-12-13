// Reine Hilfsfunktionen der Öffnen-Oberfläche (Plan O3), ohne React und ohne Server-Imports; Vitest gegen
// `src/components/app/opening-view.test.ts`.

import type { OpeningSearchHit } from '@/app/_lib/opening-actions';
import { calendarDay } from '@/core/pricing/day';

/**
 * Eine Inhalts-Zeile im Dialog, so wie der Client sie hält: Objekt mit Art und Namen (bleibt nach dem Übernehmen sichtbar), Merkmale,
 * Menge und der Kaufpreis von Hand als Text, wie er getippt wird (leer: die Öffnung verteilt).
 */
export type DraftLine = {
  key: string; kind: 'card' | 'sealed'; name: string; itemId: string | null; ownProductId: string | null; quantity: number;
  language: string; variant: string | null; condition: string; priceText: string; note: string;
  /** Spec Grading §1: nur Karten, gehört zur Kennung der Zeile und geht beim Senden mit. */ gradeCompany?: string | null; gradeLabel?: string | null; gradeCert?: string | null;
};

/** Zeile, wie sie an die Action geht (`ContentLine`). */
export type SentLine = {
  itemId: string | null; ownProductId: string | null; quantity: number; language: string; variant: string | null; condition: string; note: string;
  purchaseMinor: number | null; purchaseCurrency?: string; gradeCompany?: string | null; gradeLabel?: string | null; gradeCert?: string | null;
};

/** Preis von Hand einer Zeile in Minor; `null` ohne Preis, `undefined` bei ungültiger Eingabe. */
export function lineMinor(line: Pick<DraftLine, 'priceText'>): number | null | undefined {
  try { return inputToMinor(line.priceText); } catch { return undefined; }
}

/** Kennung einer Zeile fürs Zusammenführen: dasselbe Objekt, dieselben Merkmale und derselbe Preis von Hand (oder keiner). */
export const lineKey = (line: Pick<DraftLine, 'itemId' | 'ownProductId' | 'language' | 'variant' | 'condition' | 'note' | 'priceText' | 'gradeCompany' | 'gradeLabel' | 'gradeCert'>): string => {
  const minor = lineMinor(line);
  return JSON.stringify([line.itemId, line.ownProductId, line.language, line.variant, line.condition, line.note, minor === undefined ? `text:${line.priceText}` : minor, line.gradeCompany ?? null, line.gradeLabel ?? null, line.gradeCert ?? null]);
};

/** Höchstens so viele verschiedene Zeilen je Senden (`OPENING_CONTENT_MAX` im Kern). */
export const OPENING_LINES_MAX = 200;

/** Nicht leere Zeilen des Dialogs: leere fliegen heraus (kein Objekt oder Menge 0), gleiche Zeilen werden addiert, nichts wird geschnitten. */
export function collectLines(lines: DraftLine[]): DraftLine[] {
  const merged = new Map<string, DraftLine>();
  for (const line of lines) {
    if (!Number.isInteger(line.quantity) || line.quantity < 1 || (!line.itemId && !line.ownProductId)) continue;
    const key = lineKey(line);
    const known = merged.get(key);
    merged.set(key, known ? { ...known, quantity: known.quantity + line.quantity } : { ...line });
  }
  return [...merged.values()];
}
/** Mehr verschiedene Zeilen, als ein Senden nimmt: der Dialog meldet die Grenze und sendet nicht (Codeprüfung 02.11.2026). */
export const tooManyLines = (lines: DraftLine[]): boolean => collectLines(lines).length > OPENING_LINES_MAX;
/** Schlüssel einer neuen Zeile, den keine Zeile im Dialog trägt (auch nach Entfernen und erneutem Hinzufügen). */
export function nextLineKey(lines: Pick<DraftLine, 'key'>[], base: string): string {
  const taken = new Set(lines.map(l => l.key)); let n = lines.length;
  while (taken.has(`${base}:${n}`)) n++;
  return `${base}:${n}`;
}
/** Stückzahl beim Öffnen: 1 bis zur aktuellen Menge des Postens (nach einer Teilöffnung die Restmenge). */
export const openCount = (count: number, quantity: number | undefined): number => Math.min(Math.max(1, count), Math.max(1, quantity ?? 1));

/** Zeilen für die Action: ein Preis von Hand geht ausdrücklich in der Währung der Öffnung, sonst ohne Preis (die Öffnung verteilt). */
export function contentLines(lines: DraftLine[], currency: string): SentLine[] {
  return collectLines(lines).map(line => {
    const minor = lineMinor(line) ?? null;
    return { itemId: line.itemId, ownProductId: line.ownProductId, quantity: line.quantity, language: line.language, variant: line.variant,
      condition: line.condition, note: line.note, purchaseMinor: minor, ...(minor !== null && { purchaseCurrency: currency }),
      ...((line.gradeCompany || line.gradeLabel || line.gradeCert) && { gradeCompany: line.gradeCompany, gradeLabel: line.gradeLabel, gradeCert: line.gradeCert }) };
  });
}

const CUR = { EUR: '€', USD: '$' } as Record<string, string>;

/** Zeichen der Währung (nur die Kontowährungen); unbekannt bleibt der Code. */
export const currencySign = (currency: string) => CUR[currency] ?? currency;

/** Ganze Minor als Betrag für die Eingabe (Komma in de, Punkt in en); `null` ohne Kaufpreis → leere Eingabe. */
export const minorToInput = (minor: number | null, comma = true) => (minor === null ? '' : (minor / 100).toFixed(2).replace('.', comma ? ',' : '.'));

/** Eingabe des Kaufpreises in Minor oder null (leer heißt „keiner“, die Öffnung verteilt); Fehler für nichts Ganzes. Eine Nachkommastelle zählt Zehner-Cent. */
export function inputToMinor(value: string): number | null {
  const text = value.trim().replace(',', '.');
  if (!text) return null;
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(text)) throw new Error('INVALID_PRICE');
  const [whole, fraction = ''] = text.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

/** Heute in der Zeitzone der Instanz (JJJJ-MM-TT), wie `today()` im Bestand; Standardwert des Datums im Dialog. */
export const todayForInput = (timezone: string, now = new Date()): string => calendarDay(now, timezone);

/** Eine Zeile im Dialog mit dem Namen der Variante (Nachbesserung PR #59). */
export type NamedLine = DraftLine & { variantLabel?: string };

/** Merkmale eines gewählten Treffers, bevor er übernommen wird: Sprache, Zustand und bei Karten die Variante. */
export type Traits = { language: string; condition: string; variant: string | null; gradeCompany?: string | null; gradeLabel?: string | null; gradeCert?: string | null };
/** Startwerte: Sprache des Postens, wenn das Objekt sie hat; Karten Near Mint und die erste Variante, Sealed versiegelt. */
export const defaultTraits = (hit: Pick<OpeningSearchHit, 'kind' | 'languages' | 'variants'>, language: string): Traits => ({
  language: hit.languages.includes(language) ? language : hit.languages[0] ?? '', condition: hit.kind === 'card' ? 'NM' : 'sealed',
  variant: hit.kind === 'card' ? hit.variants[0]?.id ?? null : null,
});
/** Ein Treffer mit den gewählten Merkmalen als Zeile; Name und Varianten-Name bleiben im Entwurf (Nachbesserung PR #59). */
export const lineOfHit = (key: string, hit: OpeningSearchHit, traits: Traits): NamedLine => ({
  key, kind: hit.kind, name: hit.name, itemId: hit.own ? null : hit.id, ownProductId: hit.own ? hit.id : null, quantity: 1,
  language: traits.language, variant: hit.kind === 'card' ? traits.variant : null, condition: traits.condition, priceText: '', note: '',
  variantLabel: hit.variants.find(v => v.id === traits.variant)?.label,
  // Grading nur an Karten, sobald ein Feld gefüllt ist (Spec Grading §3): Ein halbes Grading meldet `lineError`, nichts fällt still weg.
  ...(hit.kind === 'card' && (traits.gradeCompany || traits.gradeLabel || traits.gradeCert) && { gradeCompany: traits.gradeCompany || null, gradeLabel: traits.gradeLabel || null, gradeCert: traits.gradeCert || null }),
});

/** Fehlercode einer Zeilen-Eingabe oder ''; der Dialog zeigt ihn an der Zeile, bevor er sendet. */
export function lineError(line: DraftLine): string {
  if (!Number.isInteger(line.quantity) || line.quantity < 1) return 'INVALID_QUANTITY';
  if (!line.itemId && !line.ownProductId) return 'NOT_FOUND';
  if (line.kind === 'card' && !line.variant) return 'INVALID_VARIANT';
  if (lineMinor(line) === undefined) return 'INVALID_PRICE';
  if (!line.gradeCompany !== !line.gradeLabel?.trim() || (!line.gradeCompany && line.gradeCert?.trim())) return 'INVALID_GRADE';
  return '';
}
