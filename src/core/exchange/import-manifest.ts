import { createHash } from 'node:crypto';
import type { collectionEntry, collectionFolder, importPending, ownProduct } from '../db/schema/collection';

// Manifest eines Konto-Imports (Plan Öffnen B2): je importierter Zeile Tabelle, ID und Prüfsumme der Inhaltsfelder. Die Felder sind
// fest benannt, damit eine spätere Spalte alte Manifeste nicht ungültig macht. `updated_at` zählt mit; Ordner und eigene Produkte
// haben keins, ihre Prüfsumme deckt jede Änderung an Name, Zustand oder Freigabe ab. Die Liste „Zu klären“ (Nachtrag Abgleich §2) gehört
// dazu; ein älteres Manifest ohne sie gilt als „Liste leer“, Zuordnen oder Verwerfen einer Zeile ist eine Abweichung.
export type ImportManifestTable = 'collection_entry' | 'collection_folder' | 'own_product' | 'import_pending';
export type ImportManifest = { version: 1; rows: Partial<Record<ImportManifestTable, Record<string, string>>> };
export type ImportedRows = {
  entries: (typeof collectionEntry.$inferSelect)[]; folders: (typeof collectionFolder.$inferSelect)[]; ownProducts: (typeof ownProduct.$inferSelect)[];
  pending?: (typeof importPending.$inferSelect)[];
};
export type ManifestDeviations = { missing: number; added: number; changed: number };

const digest = (values: unknown[]) => createHash('sha256').update(JSON.stringify(values)).digest('base64url').slice(0, 22);
const ENTRY_FIELDS = ['itemId', 'ownProductId', 'viaOwnProductId', 'quantity', 'language', 'variant', 'condition', 'purchaseMinor', 'purchaseCurrency',
  'purchaseDate', 'folderId', 'note', 'status', 'statusAt', 'openedFromEntryId', 'purchaseManual', 'createdAt', 'updatedAt'] as const;
const FOLDER_FIELDS = ['name', 'nameKey', 'createdAt'] as const;
const PRODUCT_FIELDS = ['gameId', 'kind', 'name', 'category', 'languages', 'variants', 'setId', 'number', 'rarity', 'editionNote', 'releaseDate', 'sourceRef',
  'restoredItem', 'state', 'promotedItemId', 'rejectedAt', 'reviewHeldAt', 'createdAt'] as const;
const PENDING_FIELDS = ['reason', 'kind', 'gameId', 'name', 'setName', 'number', 'category', 'variant', 'language', 'condition', 'quantity', 'purchaseMinor',
  'purchaseCurrency', 'purchaseDate', 'folderId', 'note', 'status', 'statusAt', 'openedFromEntryId', 'itemId', 'createdAt'] as const;
const table = <T extends { id: string }>(rows: T[], fields: readonly (keyof T)[], extra: (row: T) => unknown[] = () => []) =>
  Object.fromEntries(rows.map(row => [row.id, digest([...fields.map(f => row[f] ?? null), ...extra(row)])]));
// Druck-Hinweis (Spec Fremd-Import §2) nur, wenn gesetzt: Prüfsummen von vorher bleiben gleich, ein bestehendes Manifest gültig.
const pendingExtra = (row: typeof importPending.$inferSelect) => (row.variantHint ? [{ variantHint: row.variantHint }] : []);

export function importManifest(rows: ImportedRows): ImportManifest {
  return { version: 1, rows: { collection_entry: table(rows.entries, ENTRY_FIELDS), collection_folder: table(rows.folders, FOLDER_FIELDS),
    own_product: table(rows.ownProducts, PRODUCT_FIELDS), import_pending: table(rows.pending ?? [], PENDING_FIELDS, pendingExtra) } };
}

/** Abweichungen des heutigen Bestands vom Manifest, je Zeile gezählt: fehlt, ist dazugekommen oder hat eine andere Prüfsumme. */
export function manifestDeviations(manifest: ImportManifest, rows: ImportedRows): ManifestDeviations {
  const now = importManifest(rows); const result: ManifestDeviations = { missing: 0, added: 0, changed: 0 };
  for (const name of Object.keys(now.rows) as ImportManifestTable[]) {
    const before = manifest.rows[name] ?? {}; const after = now.rows[name] ?? {};
    for (const [id, hash] of Object.entries(before)) if (!(id in after)) result.missing++; else if (after[id] !== hash) result.changed++;
    for (const id of Object.keys(after)) if (!(id in before)) result.added++;
  }
  return result;
}

export type ImportCounts = { entries: number; folders: number; ownProducts: number };
export const importCounts = (rows: ImportedRows): ImportCounts => ({ entries: rows.entries.length, folders: rows.folders.length, ownProducts: rows.ownProducts.length });

/**
 * Einmaliger Weg für Importe ohne Manifest (`--legacy-unchanged`): Zahlen wie beim damaligen Import, kein Posten geändert
 * (`updated_at` = `created_at`, noch aktiv, ohne Herkunft und Preis von Hand), keine Zeile später angelegt als die früheste (ein Import
 * legt alles mit derselben Zeit an), eigene Produkte noch zurückgehalten und privat. Ein Katalog-Alias hängt Posten um, ohne `updated_at`
 * zu ändern (Gegenlesen #60); konservativ zählt `aliased` jeden Posten auf einer Alias-Quelle oder auf dem Ziel eines Alias, der nach
 * dem Import entstand. Ordnernamen und Namen eigener Produkte sind so nicht prüfbar; das bestätigt Oliver vorher.
 */
export type CatalogAliasRow = { oldId: string; newId: string; createdAt: string };
export function legacyDeviations(rows: ImportedRows, expected: ImportCounts, aliases: CatalogAliasRow[]): Record<'entries' | 'folders' | 'ownProducts' | 'updated' | 'createdLater' | 'released' | 'aliased', number> {
  const found = importCounts(rows);
  const created = [...rows.entries, ...rows.folders, ...rows.ownProducts].map(r => r.createdAt);
  const first = created.reduce((min, at) => (at < min ? at : min), created[0] ?? '');
  return {
    entries: Math.abs(found.entries - expected.entries), folders: Math.abs(found.folders - expected.folders), ownProducts: Math.abs(found.ownProducts - expected.ownProducts),
    updated: rows.entries.filter(e => e.updatedAt !== e.createdAt || e.status !== 'active' || e.openedFromEntryId !== null || e.purchaseManual).length,
    createdLater: created.filter(at => at !== first).length,
    released: rows.ownProducts.filter(p => p.reviewHeldAt === null || p.state !== 'private' || p.promotedItemId !== null || p.rejectedAt !== null).length,
    aliased: rows.entries.filter(e => e.itemId !== null && aliases.some(a => a.oldId === e.itemId || a.newId === e.itemId && a.createdAt > first)).length,
  };
}
