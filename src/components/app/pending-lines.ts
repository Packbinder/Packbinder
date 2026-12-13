import { conditionsFor } from './entry-traits';

// Reine Hilfsfunktionen der Liste „Zu klären“ (Nachtrag Abgleich §2, K3), ohne Darstellung, damit Vitest sie direkt prüft.

/** Gründe des Importers und des Bestell-Imports (Spec Bestellungen §3) → Schlüssel unter `pending.reason` (next-intl-Schlüssel ohne Bindestrich). */
export const PENDING_REASON_KEYS: Record<string, string> = {
  'unmatched-no-id': 'unmatchedNoId', 'unmatched-not-found': 'unmatchedNotFound', 'unmatched-ambiguous': 'unmatchedAmbiguous',
  'variant-not-allowed': 'variantNotAllowed', 'unsupported-language': 'unsupportedLanguage', 'language-choice': 'languageChoice',
  'language-not-allowed': 'languageNotAllowed', 'other-game': 'otherGame', 'invalid-condition': 'invalidCondition', 'invalid-quantity': 'invalidQuantity',
  'unknown-status': 'unknownStatus', 'order': 'order', 'order-likely-duplicate': 'orderLikelyDuplicate', 'csv': 'csv', 'csv-likely-duplicate': 'csvLikelyDuplicate',
};
export const pendingReasonKey = (reason: string): string => PENDING_REASON_KEYS[reason] ?? 'other';

/**
 * Vorbelegung der Suche beim Zuordnen: der Name aus dem Export, weil die Katalogsuche Namen findet (Set und Nummer stehen als Hinweis
 * daneben und an jedem Treffer); ohne Namen die Nummer. Höchstens 100 Zeichen wie die Suche selbst.
 */
export function pendingSearchQuery(row: { name: string; number: string | null }): string {
  const name = row.name.trim().replace(/\s+/g, ' ');
  return (name || row.number?.trim() || '').slice(0, 100);
}

export type PendingTraits = { language: string; variant: string | null; condition: string; quantity: number };
/**
 * Startwerte beim Zuordnen: die Angaben der Zeile, wo das gewählte Objekt sie erlaubt, sonst dessen erste; Menge mindestens 1. Mit einem
 * Druck-Hinweis aus einer fremden Datei (Spec Fremd-Import §2) bleibt die Variante offen, bis sie ausdrücklich gewählt ist.
 */
export function pendingTraits(row: { language: string | null; variant: string | null; variantHint?: string | null; condition: string | null; quantity: number },
  hit: { kind: 'card' | 'sealed'; languages: string[]; variants: { id: string }[] }): PendingTraits {
  const conditions = conditionsFor(hit.kind);
  return {
    language: row.language && hit.languages.includes(row.language) ? row.language : hit.languages[0] ?? '',
    variant: hit.kind === 'card' ? (row.variant && hit.variants.some(v => v.id === row.variant) ? row.variant : row.variantHint ? null : hit.variants[0]?.id ?? null) : null,
    condition: row.condition && conditions.includes(row.condition) ? row.condition : hit.kind === 'card' ? 'NM' : 'sealed',
    quantity: Number.isInteger(row.quantity) && row.quantity >= 1 && row.quantity <= 10000 ? row.quantity : 1,
  };
}
/** Startwerte für „Als eigenes Produkt anlegen“: Angaben der Zeile, sonst die erste Sprache des Spiels, versiegelt und Menge 1. */
export function ownProductDefaults(row: { language: string | null; condition: string | null; quantity: number; languages: string[] }) {
  const { language, condition, quantity } = pendingTraits({ ...row, variant: null }, { kind: 'sealed', languages: row.languages, variants: [] });
  return { language, condition, quantity };
}
/** „Sprache wählen“ gibt es nur, wenn die Sprache unklar war und der Import das Objekt schon gefunden hat. */
export const canChooseLanguage = (row: { reason: string; itemId: string | null }) => row.reason === 'language-choice' && row.itemId !== null;
