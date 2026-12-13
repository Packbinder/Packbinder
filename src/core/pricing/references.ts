import type { GameManifest } from '../modules/game-manifest';
import type { ScopeEntry } from './store/import';

/** Referenzen eines Wertfelds (Spec Preise §5): `base` misst die Abweichung, `confirm` bestätigt die Größenordnung. */
export type ReferenceFields = { base: string; confirm: string | null };

/** Referenzen je Wertfeld einer Quelle laut Manifest; Wertfelder ohne Eintrag sind „nicht geprüft“. */
export function priceReferences(manifest: Pick<GameManifest, 'priceReferences'>, source: string): Map<string, ReferenceFields> {
  return new Map(manifest.priceReferences.filter(r => r.source === source).map(r => [r.field, { base: r.base, confirm: r.confirm ?? null }]));
}
export function referenceFields(manifest: Pick<GameManifest, 'priceReferences'>, source: string, field: string): ReferenceFields | null {
  return priceReferences(manifest, source).get(field) ?? null;
}

/**
 * Umfang eines Imports samt den Referenzfeldern seiner Wertfelder, je Produkt (dieselbe externe ID). Referenzen stehen nur in
 * `price_current` (`history: false`), auch wenn ihr Wertfeld einen Verlauf hat (Spec Preise §3).
 */
export function* withReferences(scope: Iterable<ScopeEntry>, references: Map<string, ReferenceFields>): Iterable<ScopeEntry> {
  for (const entry of scope) {
    yield entry;
    const refs = references.get(entry.field); if (!refs) continue;
    yield { externalId: entry.externalId, field: refs.base, history: false };
    if (refs.confirm) yield { externalId: entry.externalId, field: refs.confirm, history: false };
  }
}
