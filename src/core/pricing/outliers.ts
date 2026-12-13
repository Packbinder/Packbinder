// Ausreißer: markieren statt ändern, ohne Gedächtnis (Spec Preise §5, Entscheid Oliver 25.10.2026). Reine Entscheidung je
// (Reihe, Tag) nur aus Rohwert und Referenzen desselben Tages und derselben Quellzeile; das SQL steht unter
// src/core/db/prices/outliers.ts.

/** Schwelle `T` der Abweichung von der Referenz (Instanz-Einstellung, `priceOutlierThreshold`). */
export const OUTLIER_THRESHOLD = { min: 0.2, max: 5, default: 0.5 } as const;
/** Unter 10 Cent ist kein Wert auffällig. */
export const OUTLIER_MIN_MINOR = 10;

export type OutlierInput = {
  /** Rohwert heute in Cent; `null` heißt kein Marktpreis. */
  value: number | null;
  /** 7- und 30-Tage-Durchschnitt desselben Tages; `null` heißt fehlt, `null` oder `0` in der Quelle. */
  avg7: number | null; avg30: number | null;
  threshold: number;
};
export type OutlierDecision = { held: boolean; counted: number | null; reference: 'avg7' | 'avg30' | null };

/**
 * r = avg7, ersatzweise avg30. Gehalten, wenn v ≥ 10 Cent und |v − r| > T · r (ganzzahlig in Cent, ohne Zwischenrundung);
 * dann zählt r statt v. Ohne r ist der Wert nicht geprüft, ohne v gibt es keinen Preis. Ein Sprung, dem avg7 schon folgt, ist
 * damit nicht auffällig; ein zehnfacher Sprung bei kaum gestiegenem avg7 bleibt gehalten, an jedem Tag aufs Neue.
 */
export function decideOutlier(input: OutlierInput): OutlierDecision {
  const { value, threshold } = input;
  const reference = input.avg7 !== null ? 'avg7' : input.avg30 !== null ? 'avg30' : null;
  const r = reference === 'avg7' ? input.avg7 : reference === 'avg30' ? input.avg30 : null;
  if (value === null || r === null || value < OUTLIER_MIN_MINOR || Math.abs(value - r) <= threshold * r) return { held: false, counted: null, reference: null };
  return { held: true, counted: r, reference };
}
