import type Database from 'better-sqlite3';
import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { collectionEntry } from '../../db/schema/collection';
import { catalogItem, catalogPriceKey } from '../../db/schema/catalog';
/** Regeln der Quelle für ihre Preis-Schlüssel (Spec Preise §7.3): nur Posten in diesen Sprachen; nur Schlüssel genau eines Objekts. */
export type PriceKeyRules = { languages?: readonly string[]; exclusive?: boolean };
// Ein Schlüssel, den noch ein anderes Objekt trägt, ist mehrdeutig.
const unique = sql`NOT EXISTS (SELECT 1 FROM catalog_price_key o WHERE o.source = ${catalogPriceKey.source} AND o.external_id = ${catalogPriceKey.externalId} AND o.field = ${catalogPriceKey.field} AND o.item_id <> ${catalogPriceKey.itemId})`;
// Only identifiers actually needed by collection entries, across all accounts.
export function neededPriceKeys(tx: Db, gameId: string, source: string, rules: PriceKeyRules = {}) {
  return tx.selectDistinct({ externalId: catalogPriceKey.externalId, field: catalogPriceKey.field }).from(catalogPriceKey)
    .innerJoin(catalogItem, eq(catalogItem.id, catalogPriceKey.itemId))
    .innerJoin(collectionEntry, and(eq(collectionEntry.itemId, catalogItem.id), or(eq(collectionEntry.variant, catalogPriceKey.variant), and(isNull(collectionEntry.variant), eq(catalogPriceKey.variant, '')))))
    .where(and(eq(catalogItem.gameId, gameId), eq(catalogPriceKey.source, source), rules.languages ? inArray(collectionEntry.language, [...rules.languages]) : undefined, rules.exclusive ? unique : undefined)).all();
}
/** Alle Preisreihen der aktiven Katalog-Objekte eines Spiels und einer Quelle (Profile Sammler und Pro), stromweise gelesen. */
export function* allPriceKeys(tx: Db, gameId: string, source: string, rules: PriceKeyRules = {}): Iterable<{ externalId: string; field: string }> {
  const rows = tx.$client.prepare(`SELECT DISTINCT k.external_id AS externalId, k.field FROM catalog_price_key k JOIN catalog_item i ON i.id = k.item_id
    WHERE i.game_id = ? AND k.source = ? AND i.status = 'active'${rules.exclusive ? ' AND NOT EXISTS (SELECT 1 FROM catalog_price_key o WHERE o.source = k.source AND o.external_id = k.external_id AND o.field = k.field AND o.item_id <> k.item_id)' : ''}`);
  for (const row of rows.iterate(gameId, source)) yield row as { externalId: string; field: string };
}
/**
 * Schlüssel, die außer `itemId` noch ein anderes Objekt trägt (mehrdeutig, Spec Preise §7.3). Für Quellen mit `exclusivePriceKeys` gilt
 * ihr Preis beim Lesen für kein Objekt, auch wenn er vor dem zweiten Objekt gespeichert wurde.
 */
// `+k.source` hält SQLite davon ab, für `k` den Index `catalog_price_key_lookup` nur über die Quelle zu nehmen: Das las je Objekt alle
// Schlüssel der Quelle (300.000 bei Cardmarket, 160 ms) statt der wenigen des Objekts über den Primärschlüssel (Ausfall 24.11.2026).
const AMBIGUOUS_OF_ITEM_SQL = `SELECT DISTINCT k.external_id AS externalId, k.field FROM catalog_price_key k WHERE k.item_id = ? AND +k.source = ?
    AND EXISTS (SELECT 1 FROM catalog_price_key o WHERE o.source = k.source AND o.external_id = k.external_id AND o.field = k.field AND o.item_id <> k.item_id)`;
// Stapel-Abfragen über viele IDs, vorbereitet je Verbindung und Text: der Summenmodus und die Wert-Sortierung (Spec TCG-27) fragen viele
// Stapel zu 500. Drizzle baute jede `inArray` mit 500 Werten neu; das kostete bei der Wert-Sortierung eines ganzen Spiels den Großteil der Zeit.
const batchStatements = new WeakMap<object, Map<string, Database.Statement<unknown[]>>>();
function batchStatement(tx: Db, text: string) {
  let cache = batchStatements.get(tx.$client); if (!cache) { cache = new Map(); batchStatements.set(tx.$client, cache); }
  let statement = cache.get(text); if (!statement) { statement = tx.$client.prepare<unknown[]>(text); cache.set(text, statement); }
  return statement;
}
const ambiguousOfItems = (tx: Db, n: number) => batchStatement(tx, ambiguousOfItemsSql(n));
const marks = (n: number) => Array.from({ length: n }, () => '?').join(', ');
/** Alle Preis-Schlüssel der genannten Objekte (höchstens ein Stapel), wie `select().from(catalogPriceKey)`. */
export function priceKeysOfItems(tx: Db, itemIds: string[]): (typeof catalogPriceKey.$inferSelect)[] {
  if (!itemIds.length) return [];
  return batchStatement(tx, `SELECT item_id AS itemId, variant, source, external_id AS externalId, field FROM catalog_price_key WHERE item_id IN (${marks(itemIds.length)})`)
    .all(...itemIds) as (typeof catalogPriceKey.$inferSelect)[];
}
/** Aktive Objekte eingeschalteter Spiele unter den genannten (höchstens ein Stapel), mit Spiel und Art. */
export function activeItemsOfEnabledGames(tx: Db, itemIds: string[]): { id: string; gameId: string; kind: 'card' | 'sealed' }[] {
  if (!itemIds.length) return [];
  return batchStatement(tx, `SELECT i.id, i.game_id AS gameId, i.kind FROM catalog_item i JOIN catalog_game g ON g.id = i.game_id AND g.enabled = 1
    WHERE i.status = 'active' AND i.id IN (${marks(itemIds.length)})`).all(...itemIds) as { id: string; gameId: string; kind: 'card' | 'sealed' }[];
}
const ambiguousOfItemsSql = (n: number) => `SELECT DISTINCT k.item_id AS itemId, k.external_id AS externalId, k.field FROM catalog_price_key k WHERE +k.source = ? AND k.item_id IN (${Array.from({ length: n }, () => '?').join(', ')})
    AND EXISTS (SELECT 1 FROM catalog_price_key o WHERE o.source = k.source AND o.external_id = k.external_id AND o.field = k.field AND o.item_id <> k.item_id)`;
export function ambiguousKeysOf(tx: Db, itemId: string, source: string): Set<string> {
  const rows = tx.$client.prepare(AMBIGUOUS_OF_ITEM_SQL).all(itemId, source) as { externalId: string; field: string }[];
  return new Set(rows.map(r => `${r.externalId}\t${r.field}`));
}
/** Wie `ambiguousKeysOf`, für viele Objekte in einer Abfrage (Summenmodus, Spec Set-Fortschritt A3); Schlüssel `itemId\texternalId\tfield`. */
export function ambiguousKeysOfItems(tx: Db, itemIds: string[], source: string): Set<string> {
  if (!itemIds.length) return new Set();
  const rows = ambiguousOfItems(tx, itemIds.length).all(source, ...itemIds) as { itemId: string; externalId: string; field: string }[];
  return new Set(rows.map(r => `${r.itemId}\t${r.externalId}\t${r.field}`));
}
/** Zahl der mehrdeutigen Schlüssel (mehr als ein Objekt) eines Spiels und einer Quelle, für das Ergebnis des Abrufs. */
export function ambiguousPriceKeys(tx: Db, gameId: string, source: string): number {
  return tx.$client.prepare(`SELECT count(*) FROM (SELECT 1 FROM catalog_price_key k JOIN catalog_item i ON i.id = k.item_id
    WHERE i.game_id = ? AND k.source = ? GROUP BY k.external_id, k.field HAVING count(DISTINCT k.item_id) > 1)`).pluck().get(gameId, source) as number;
}


/** Resolve a catalog source ID to exactly one price key of the target source, without names or user data. */
export function archivePriceKeyLookup(tx: Db, gameId: string, targetSource: string): import('../../pricing/archive').ArchiveKeyLookup {
  const keys = tx.$client.prepare(`SELECT DISTINCT p.item_id AS itemId, p.external_id AS externalId, p.field
    FROM catalog_source_key k JOIN catalog_item i ON i.id = k.item_id JOIN catalog_price_key p ON p.item_id = i.id
    WHERE k.source = ? AND k.external_id = ? AND i.game_id = ? AND i.kind = ?
      AND p.source = ? AND p.variant = ? AND p.field = ?`);
  const other = tx.$client.prepare(`SELECT 1 FROM catalog_price_key WHERE source = ? AND external_id = ? AND field = ? AND item_id <> ? LIMIT 1`);
  return key => {
    const rows = keys.all(key.source, key.externalId, gameId, key.variant === '' ? 'sealed' : 'card', targetSource, key.variant, key.field) as { itemId: string; externalId: string; field: string }[];
    if (rows.length !== 1) return { skip: rows.length ? 'ambiguous-id' : 'unmapped' };
    const hit = rows[0];
    if (other.get(targetSource, hit.externalId, hit.field, hit.itemId)) return { skip: 'ambiguous-id' };
    return { externalId: hit.externalId, field: hit.field };
  };
}
/** Nummern der Katalogkarten eines Spiels mit diesem Quellschlüssel (Archiv-Import, TCG-17), ohne Namen oder Nutzerdaten. */
export function archiveCardNumbers(tx: Db, gameId: string): import('../../pricing/archive').ArchiveCardNumbers {
  const numbers = tx.$client.prepare(`SELECT i.number FROM catalog_source_key k JOIN catalog_item i ON i.id = k.item_id
    WHERE k.source = ? AND k.external_id = ? AND i.game_id = ? AND i.kind = 'card'`).pluck();
  return key => numbers.all(key.source, key.externalId, gameId) as (string | null)[];
}
