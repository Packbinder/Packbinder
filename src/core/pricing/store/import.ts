import type { PriceDb } from '../../db/prices/file';
import { commitStage, recordRun, recordUnchanged, sourceState, stageStatements, type CommitResult } from '../../db/prices/import';
export { recordUnchanged, sourceState };
import { clearRecomputePending, recomputeLatestDay, recomputePending, type OutlierConfig, type OutlierReferences } from '../../db/prices/outliers';
import { decideOutlier } from '../outliers';

/** Eine Preisreihe im Umfang des Imports. `history: false` für Referenzfelder: nur `price_current`, kein Verlauf (Spec Preise §3). */
export type ScopeEntry = { externalId: string; field: string; history?: boolean };
export type PriceImport = {
  /** Werte eines Produkts aus der Liste; Felder außerhalb des Umfangs werden ignoriert. */
  add(externalId: string, fields: Record<string, unknown>): void;
  commit(input: { day: string; now: Date; dataCreatedAt: string | null; state?: string }): CommitResult;
};

/** Quellwert in Cent; fehlt, `null`, `0`, negativ oder kein endlicher Betrag: kein Marktpreis (Spec Preise §4.3). */
export function priceMinor(value: unknown): number | null {
  if (typeof value !== 'number') return null;
  const minor = Math.round((value + Number.EPSILON) * 100);
  return Number.isSafeInteger(minor) && minor > 0 ? minor : null;
}

/**
 * Vorbereiten eines Imports für eine Quelle in die Preisdatei eines Spiels. Der Umfang steht vorab mit `NULL` im Staging;
 * fehlt ein Produkt in der Liste, bleibt es `NULL` und beendet damit seine Reihen. Ohne `commit` bleibt der veröffentlichte
 * Stand unverändert; der nächste Import leert das Staging. `outliers`: Referenzen je Wertfeld und Schwelle der Ausreißerprüfung
 * (Spec Preise §5); ohne sie ist jeder Rohwert zugelassen.
 */
export function beginImport(db: PriceDb, opts: { source: string; currency?: string; scope: Iterable<ScopeEntry>; requireMatch?: boolean; outliers?: OutlierConfig }): PriceImport {
  const currency = opts.currency ?? 'EUR'; const stage = stageStatements(db, opts.source, currency);
  stage.clear();
  for (const entry of opts.scope) stage.scope(entry.externalId, entry.field, entry.history !== false);
  stage.flush();
  return {
    add(externalId, fields) { for (const [field, value] of Object.entries(fields)) stage.value(externalId, field, priceMinor(value)); },
    commit(input) {
      stage.flush();
      if (opts.requireMatch && stage.matched() === 0) throw Error('PRICE_SCOPE_UNMATCHED');
      return commitStage(db, { source: opts.source, currency, day: input.day, publishedAt: input.now.toISOString(), dataCreatedAt: input.dataCreatedAt, ...(input.state !== undefined && { state: input.state }) },
        opts.outliers && { config: opts.outliers, decide: decideOutlier });
    },
  };
}

/** Abruf gescheitert (`error`) oder Quelle aus (`off`): nur `import_run`, die Werte bleiben unverändert. */
export function recordImportFailure(db: PriceDb, input: { source: string; day: string; now: Date; status: 'error' | 'off'; error: string | null }): void {
  recordRun(db, { source: input.source, day: input.day, status: input.status, publishedAt: input.now.toISOString(), errorCode: input.error === null ? null : input.error.slice(0, 200) });
}

/**
 * Nach dem Umbau einer Datei von Version 2 (Entscheid Oliver 25.10.2026): je Quelle den jüngsten `ok`-Tag zustandslos neu bewerten
 * (seine Referenzen stehen in `price_current`); ältere Tage behalten ihre gespeicherte Bewertung. Ohne ausstehenden Umbau nichts.
 * Gibt je Quelle den neu bewerteten Tag zurück.
 */
export function recomputeAfterUpgrade(db: PriceDb, sources: { source: string; currency?: string; references: OutlierReferences }[], threshold: number): Record<string, string> {
  if (!recomputePending(db)) return {};
  const done: Record<string, string> = {};
  for (const { source, currency, references } of sources) {
    const day = recomputeLatestDay(db, source, currency ?? 'EUR', { references, threshold }, decideOutlier);
    if (day) done[source] = day;
  }
  clearRecomputePending(db);
  return done;
}
