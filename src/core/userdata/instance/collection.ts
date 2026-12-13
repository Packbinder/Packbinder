import { and, asc, count, desc, eq, inArray, isNull, ne } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { catalogAlias, catalogCandidate, catalogItem, catalogPackageKey, catalogPriceKey, catalogSourceKey } from '../../db/schema/catalog';
import { catalogConfirmation, catalogLink, collectionEntry, ownProduct, wishlistItem } from '../../db/schema/collection';
import { OWN_ORIGIN } from '../../catalog/fields';
import { isLocalId } from '../../catalog/ids';
import { gameManifest } from '../../collection/rules';
type Subject = { kind: 'own_product' | 'candidate' | 'correction'; id: string };
type Reference = { itemId?: string; ownProductId?: string; ownerId?: string };
export function repointEntries(tx: Db, from: Reference, to: { itemId?: string; ownProductId?: string }): void {
  if (!from.itemId && !from.ownProductId) throw new Error('Umhängen braucht einen Bezug');
  tx.update(collectionEntry).set({ itemId: to.itemId ?? null, ownProductId: to.ownProductId ?? null,
    // Anderes Objekt (eigenes Produkt ↔ Katalog-Objekt): der Besitzbeginn für den Verlauf beginnt neu (Spec Preise §2).
    viaOwnProductId: to.itemId ? from.ownProductId ?? null : null, updatedAt: new Date().toISOString(), ownedSince: new Date().toISOString() })
    .where(and(from.itemId ? eq(collectionEntry.itemId, from.itemId) : eq(collectionEntry.ownProductId, from.ownProductId!),
      from.ownerId ? eq(collectionEntry.userId, from.ownerId) : undefined,
      from.itemId && to.ownProductId ? eq(collectionEntry.viaOwnProductId, to.ownProductId) : undefined)).run();
}
export function foreignEntryCount(tx: Db, itemId: string, ownerId: string): number {
  return tx.select({ id: collectionEntry.id }).from(collectionEntry).where(and(eq(collectionEntry.itemId, itemId), ne(collectionEntry.userId, ownerId))).all().length;
}
/** Ein Posten (jeder Status, jedes Konto) oder Wunsch nutzt diese Variante des Objekts: eine ergänzte Variante bleibt dann (Spec Katalog korrigieren §3.3). */
export function variantInUse(tx: Db, itemId: string, variant: string): boolean {
  return !!tx.select({ id: collectionEntry.id }).from(collectionEntry).where(and(eq(collectionEntry.itemId, itemId), eq(collectionEntry.variant, variant))).get()
    || !!tx.select({ id: wishlistItem.id }).from(wishlistItem).where(and(eq(wishlistItem.itemId, itemId), eq(wishlistItem.variant, variant))).get();
}
export function ownProductForPromotion(tx: Db, id: string) { return tx.select().from(ownProduct).where(eq(ownProduct.id, id)).get(); }
export function setOwnProductState(tx: Db, id: string, state: 'private' | 'public' | 'merged', itemId?: string): void {
  tx.update(ownProduct).set({ state, promotedItemId: itemId ?? null }).where(eq(ownProduct.id, id)).run();
}
export function canRepointOwnProduct(tx: Db, ownId: string, itemId: string): boolean {
  const own = ownProductForPromotion(tx, ownId); const item = tx.select().from(catalogItem).where(eq(catalogItem.id, itemId)).get();
  if (!own || !item || own.gameId !== item.gameId || own.kind !== item.kind || item.status !== 'active') return false;
  const languages = item.languages?.length ? item.languages : gameManifest(item.gameId).languages;
  return tx.select().from(collectionEntry).where(eq(collectionEntry.ownProductId, ownId)).all().every(entry =>
    languages.includes(entry.language) && (item.kind !== 'card' || !!entry.variant && !!item.variants?.includes(entry.variant)));
}
export function mergeOwnProductsByKey(tx: Db, gameId: string): void {
  // Vom Admin abgelehnte Produkte bleiben privat beim Eigentümer, auch wenn der Abgleich ihren Schlüssel bringt (Plan M5 C2).
  // Ebenso zurückgehaltene (Spec Umzug §2.2), bis der Eigentümer sie zur Prüfung gibt.
  for (const own of tx.select().from(ownProduct).where(and(eq(ownProduct.gameId, gameId), eq(ownProduct.state, 'private'), isNull(ownProduct.rejectedAt), isNull(ownProduct.reviewHeldAt))).all()) {
    const ref = own.sourceRef; if (ref?.evidence !== 'unique' || !ref.externalId) continue;
    const key = tx.select().from(catalogSourceKey).where(and(eq(catalogSourceKey.source, ref.source), eq(catalogSourceKey.externalId, ref.externalId))).get();
    if (!key || !canRepointOwnProduct(tx, own.id, key.itemId)) continue;
    repointEntries(tx, { ownProductId: own.id, ownerId: own.userId }, { itemId: key.itemId }); setOwnProductState(tx, own.id, 'merged', key.itemId);
  }
}
/** Private Produkte (ohne die des genannten Kontos), ohne Eigentümer und Quellenangaben (Spec §6). */
export function unconfirmedProducts(tx: Db, exceptUserId: string | null, gameIds: string[]) {
  if (!gameIds.length) return [];
  return tx.select({ id: ownProduct.id, kind: ownProduct.kind, gameId: ownProduct.gameId, name: ownProduct.name, category: ownProduct.category,
    setId: ownProduct.setId, number: ownProduct.number, releaseDate: ownProduct.releaseDate, createdAt: ownProduct.createdAt })
    .from(ownProduct).where(and(eq(ownProduct.state, 'private'), isNull(ownProduct.rejectedAt), isNull(ownProduct.reviewHeldAt), inArray(ownProduct.gameId, gameIds), exceptUserId === null ? undefined : ne(ownProduct.userId, exceptUserId))).all();
}
/** Anzahl wie `unconfirmedProducts`, in SQL gezählt (Menüpunkt Prüfen). */
export function unconfirmedProductCount(tx: Db, exceptUserId: string | null, gameIds: string[]): number {
  if (!gameIds.length) return 0;
  return tx.select({ n: count() }).from(ownProduct).where(and(eq(ownProduct.state, 'private'), isNull(ownProduct.rejectedAt), isNull(ownProduct.reviewHeldAt), inArray(ownProduct.gameId, gameIds),
    exceptUserId === null ? undefined : ne(ownProduct.userId, exceptUserId))).get()!.n;
}
/** Offene, nicht abgelehnte private Produkte aller Konten für den Admin, eine Seite in SQL (Plan M5 C2). */
export function unclassifiedProductsPage(tx: Db, limit: number, offset: number) {
  const where = and(eq(ownProduct.state, 'private'), isNull(ownProduct.rejectedAt), isNull(ownProduct.reviewHeldAt));
  const total = tx.select({ n: count() }).from(ownProduct).where(where).get()!.n;
  const rows = limit > 0 ? tx.select({ id: ownProduct.id, kind: ownProduct.kind, gameId: ownProduct.gameId, name: ownProduct.name, category: ownProduct.category,
    setId: ownProduct.setId, number: ownProduct.number, releaseDate: ownProduct.releaseDate, createdAt: ownProduct.createdAt })
    .from(ownProduct).where(where).orderBy(asc(ownProduct.createdAt), asc(ownProduct.id)).limit(limit).offset(offset).all() : [];
  return { total, rows };
}
/** Nicht zurückgenommene Bestätigungen je Gegenstand (Admin-Listen, Plan M5 C2); ohne bestätigende Konten. Nur für die IDs
 * einer Seite (höchstens 100), nie für eine ganze Liste. */
export function activeConfirmationCounts(tx: Db, kind: Subject['kind'], ids: string[]): Map<string, number> {
  if (!ids.length) return new Map();
  if (ids.length > 500) throw new Error('Bestätigungen nur seitenweise zählen');
  const rows = tx.select({ id: catalogConfirmation.subjectId, n: count() }).from(catalogConfirmation)
    .where(and(eq(catalogConfirmation.subjectKind, kind), inArray(catalogConfirmation.subjectId, ids), isNull(catalogConfirmation.revokedAt)))
    .groupBy(catalogConfirmation.subjectId).all();
  return new Map(rows.map(row => [row.id, row.n]));
}
/** Admin lehnt ab: das Produkt bleibt privat beim Eigentümer. false, wenn es kein offenes privates Produkt ist. */
export function rejectOwnProductTx(tx: Db, id: string): boolean {
  return !!tx.update(ownProduct).set({ rejectedAt: new Date().toISOString() })
    .where(and(eq(ownProduct.id, id), eq(ownProduct.state, 'private'), isNull(ownProduct.rejectedAt))).returning({ id: ownProduct.id }).get();
}
/** Beförderte oder zusammengeführte Produkte mit ihrem Katalog-Objekt, ohne Eigentümer (Liste „bestätigt“), eine Seite in SQL. */
export function confirmedProductsPage(tx: Db, limit: number, offset: number) {
  const where = ne(ownProduct.state, 'private');
  const total = tx.select({ n: count() }).from(ownProduct).innerJoin(catalogItem, eq(catalogItem.id, ownProduct.promotedItemId)).where(where).get()!.n;
  const rows = limit > 0 ? tx.select({ id: ownProduct.id, kind: ownProduct.kind, gameId: ownProduct.gameId, name: ownProduct.name, category: ownProduct.category,
    setId: ownProduct.setId, number: ownProduct.number, state: ownProduct.state, itemId: catalogItem.id, itemStatus: catalogItem.status, createdAt: ownProduct.createdAt })
    .from(ownProduct).innerJoin(catalogItem, eq(catalogItem.id, ownProduct.promotedItemId)).where(where)
    .orderBy(desc(ownProduct.createdAt), asc(ownProduct.id)).limit(limit).offset(offset).all() : [];
  return { total, rows };
}
function restoreOwnerEntries(tx: Db, own: NonNullable<ReturnType<typeof ownProductForPromotion>>): void {
  const entries = tx.select().from(collectionEntry).where(and(eq(collectionEntry.itemId, own.promotedItemId!), eq(collectionEntry.userId, own.userId), eq(collectionEntry.viaOwnProductId, own.id))).all();
  // Entries added through this product after its merge may use additional catalog traits.
  tx.update(ownProduct).set({ languages: [...new Set([...own.languages, ...entries.map(entry => entry.language)])],
    variants: own.kind === 'card' ? [...new Set([...own.variants, ...entries.flatMap(entry => entry.variant ? [entry.variant] : [])])] : [] }).where(eq(ownProduct.id, own.id)).run();
  repointEntries(tx, { itemId: own.promotedItemId!, ownerId: own.userId }, { ownProductId: own.id });
  setOwnProductState(tx, own.id, 'private');
}
export function revokeSubject(tx: Db, subject: Subject): void {
  tx.update(catalogConfirmation).set({ revokedAt: new Date().toISOString() }).where(and(eq(catalogConfirmation.subjectKind, subject.kind), eq(catalogConfirmation.subjectId, subject.id))).run();
  if (subject.kind !== 'own_product') return;
  const own = ownProductForPromotion(tx, subject.id); if (!own) return;
  if (own.sourceRef) tx.update(ownProduct).set({ sourceRef: { source: own.sourceRef.source,
    ...(own.sourceRef.url ? { url: own.sourceRef.url } : {}), evidence: 'none' } }).where(eq(ownProduct.id, own.id)).run();
  if (own.state === 'private' || !own.promotedItemId) return;
  const itemId = own.promotedItemId;
  if (own.state === 'merged') {
    restoreOwnerEntries(tx, own); return;
  }
  const item = tx.select().from(catalogItem).where(eq(catalogItem.id, itemId)).get();
  if (!item || !isLocalId(itemId) || !Object.keys(item.fieldOrigin).length || Object.values(item.fieldOrigin).some(v => v !== OWN_ORIGIN)) return;
  if (tx.select().from(catalogPackageKey).where(and(eq(catalogPackageKey.keyspace, 'item'), eq(catalogPackageKey.packageId, itemId))).get()) return;
  if (foreignEntryCount(tx, itemId, own.userId)) return;
  // A second product's reference or confirmation also keeps the shared catalog object alive.
  const others = tx.select().from(ownProduct).where(and(eq(ownProduct.promotedItemId, itemId), ne(ownProduct.id, own.id))).all();
  if (others.length) return;
  restoreOwnerEntries(tx, own);
  // Direct owner entries retain the catalog object even after this product returns to private.
  if (tx.select({ id: collectionEntry.id }).from(collectionEntry).where(eq(collectionEntry.itemId, itemId)).get()) return;
  tx.delete(catalogLink).where(eq(catalogLink.itemId, itemId)).run();
  tx.delete(catalogPriceKey).where(eq(catalogPriceKey.itemId, itemId)).run();
  tx.delete(catalogSourceKey).where(eq(catalogSourceKey.itemId, itemId)).run();
  tx.delete(catalogAlias).where(eq(catalogAlias.newId, itemId)).run();
  tx.update(catalogCandidate).set({ itemId: null }).where(eq(catalogCandidate.itemId, itemId)).run();
  tx.delete(catalogItem).where(eq(catalogItem.id, itemId)).run();
}
