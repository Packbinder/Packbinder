import { and, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import type { UserContext } from '../../auth/types';
import { getRuntime } from '../../runtime';
import { user } from '../../db/schema/auth';
import { collectionEntry, ownProduct } from '../../db/schema/collection';
import { catalogGame, catalogItem, catalogSet } from '../../db/schema/catalog';
import type { EntryFilter } from '../../collection/types';
export function valueEntries(ctx: UserContext, filter: EntryFilter = {}) {
  const db = ctx.db ?? getRuntime().db;
  const game = sql<string>`coalesce(${catalogItem.gameId}, ${ownProduct.gameId})`;
  return db.select({ entry: collectionEntry, gameId: game, kind: sql<'card' | 'sealed'>`coalesce(${catalogItem.kind}, ${ownProduct.kind})`, setId: sql<string | null>`coalesce(${catalogItem.setId}, ${ownProduct.setId})` }).from(collectionEntry)
    .leftJoin(catalogItem, eq(catalogItem.id, collectionEntry.itemId))
    .leftJoin(ownProduct, and(eq(ownProduct.id, collectionEntry.ownProductId), eq(ownProduct.userId, ctx.userId)))
    .innerJoin(catalogGame, and(eq(catalogGame.id, game), eq(catalogGame.enabled, true)))
    .where(and(eq(collectionEntry.userId, ctx.userId), eq(collectionEntry.status, 'active'), filter.gameId ? eq(catalogGame.id, filter.gameId) : undefined,
      filter.kind ? eq(sql`coalesce(${catalogItem.kind}, ${ownProduct.kind})`, filter.kind) : undefined,
      filter.folderId === null ? isNull(collectionEntry.folderId) : filter.folderId !== undefined ? eq(collectionEntry.folderId, filter.folderId) : undefined))
    .orderBy(collectionEntry.createdAt, collectionEntry.id).all();
}

export function linkDetails(ctx: UserContext, id: string) {
  const db = ctx.db ?? getRuntime().db;
  return db.select({ itemId: collectionEntry.itemId, language: collectionEntry.language, condition: collectionEntry.condition, country: user.country,
    name: sql<string>`coalesce(${catalogItem.nameEn}, ${ownProduct.name})`, gameId: sql<string>`coalesce(${catalogItem.gameId}, ${ownProduct.gameId})` }).from(collectionEntry)
    .innerJoin(user, and(eq(user.id, collectionEntry.userId), eq(user.id, ctx.userId)))
    .leftJoin(catalogItem, eq(catalogItem.id, collectionEntry.itemId))
    .leftJoin(ownProduct, and(eq(ownProduct.id, collectionEntry.ownProductId), eq(ownProduct.userId, ctx.userId)))
    .where(and(eq(collectionEntry.userId, ctx.userId), eq(collectionEntry.id, id))).get();
}

/** Verschiedene (Objekt, Variante) des eigenen Bestands unter den genannten Katalog-Objekten, nur eingeschaltete Spiele; Sealed mit Variante `''`. */
export function ownedVariants(ctx: UserContext, itemIds: string[]): { itemId: string; variant: string; gameId: string; kind: 'card' | 'sealed' }[] {
  if (!itemIds.length) return [];
  const db = ctx.db ?? getRuntime().db;
  const query = (items: SQL | undefined) => db.selectDistinct({ itemId: catalogItem.id, variant: sql<string>`coalesce(${collectionEntry.variant}, '')`, gameId: catalogItem.gameId, kind: catalogItem.kind }).from(collectionEntry)
    .innerJoin(catalogItem, eq(catalogItem.id, collectionEntry.itemId))
    .innerJoin(catalogGame, and(eq(catalogGame.id, catalogItem.gameId), eq(catalogGame.enabled, true)))
    .where(and(eq(collectionEntry.userId, ctx.userId), eq(collectionEntry.status, 'active'), items))
    .orderBy(catalogItem.id, sql`coalesce(${collectionEntry.variant}, '')`).all();
  if (itemIds.length <= 500) return query(inArray(collectionEntry.itemId, itemIds));
  // Viele Objekte (Wert-Sortierung einer ganzen Liste, Spec TCG-27): eine Abfrage über die eigenen Posten, ohne Kappung.
  const wanted = new Set(itemIds);
  return query(undefined).filter(row => wanted.has(row.itemId));
}

/**
 * Frühester Besitzbeginn (`owned_since`) eines eigenen Postens dieser (Objekt, Variante) in einem eingeschalteten Spiel (ISO-Zeit);
 * `null` ohne Besitz. Nie `created_at`: das lässt sich über eine Exportdatei oder einen Variantenwechsel zurückdatieren. Sealed: `null`.
 */
export function ownVariantSince(ctx: UserContext, itemId: string, variant: string | null, languages?: readonly string[]): string | null {
  const db = ctx.db ?? getRuntime().db;
  const row = db.select({ since: sql<string | null>`min(${collectionEntry.ownedSince})` }).from(collectionEntry)
    .innerJoin(catalogItem, eq(catalogItem.id, collectionEntry.itemId))
    .innerJoin(catalogGame, and(eq(catalogGame.id, catalogItem.gameId), eq(catalogGame.enabled, true)))
    .where(and(eq(collectionEntry.userId, ctx.userId), eq(collectionEntry.status, 'active'), eq(collectionEntry.itemId, itemId), sql`coalesce(${collectionEntry.variant}, '') = ${variant ?? ''}`,
      languages ? inArray(collectionEntry.language, [...languages]) : undefined)).get();
  return row?.since ?? null;
}

/**
 * Frühester Besitzbeginn je eigener (Objekt, Variante) in eingeschalteten Spielen, eine Abfrage (Schlüssel `itemId\tvariante`, Sealed `''`);
 * zusätzlich je Sprache (`itemId\tvariante\tsprache`) für Quellen mit Sprachregel (Spec Preise §7.3).
 */
export function ownVariantsSince(ctx: UserContext): Map<string, string> {
  const db = ctx.db ?? getRuntime().db;
  const rows = db.select({ itemId: collectionEntry.itemId, variant: sql<string>`coalesce(${collectionEntry.variant}, '')`, language: collectionEntry.language, since: sql<string>`min(${collectionEntry.ownedSince})` }).from(collectionEntry)
    .innerJoin(catalogItem, eq(catalogItem.id, collectionEntry.itemId))
    .innerJoin(catalogGame, and(eq(catalogGame.id, catalogItem.gameId), eq(catalogGame.enabled, true)))
    .where(and(eq(collectionEntry.userId, ctx.userId), eq(collectionEntry.status, 'active'))).groupBy(collectionEntry.itemId, sql`coalesce(${collectionEntry.variant}, '')`, collectionEntry.language).all();
  const out = new Map<string, string>();
  for (const r of rows) {
    const key = `${r.itemId}\t${r.variant}`; out.set(`${key}\t${r.language}`, r.since);
    const all = out.get(key); if (!all || r.since < all) out.set(key, r.since);
  }
  return out;
}

/** Aktive Posten mit Katalogobjekt eingeschalteter Spiele samt Name und Set, für Top und Flop (Spec Rückblick §4); eigene Produkte haben keinen Marktwert. */
export function moverEntries(ctx: UserContext) {
  const db = ctx.db ?? getRuntime().db;
  return db.select({ entryId: collectionEntry.id, itemId: catalogItem.id, variant: collectionEntry.variant, language: collectionEntry.language, condition: collectionEntry.condition, gradeCompany: collectionEntry.gradeCompany, quantity: collectionEntry.quantity, ownedSince: collectionEntry.ownedSince,
    gameId: catalogItem.gameId, kind: catalogItem.kind, nameEn: catalogItem.nameEn, nameDe: catalogItem.nameDe, number: catalogItem.number, setNameEn: catalogSet.nameEn, setNameDe: catalogSet.nameDe, setCode: catalogSet.code })
    .from(collectionEntry).innerJoin(catalogItem, eq(catalogItem.id, collectionEntry.itemId)).innerJoin(catalogGame, and(eq(catalogGame.id, catalogItem.gameId), eq(catalogGame.enabled, true)))
    .leftJoin(catalogSet, eq(catalogSet.id, catalogItem.setId)).where(and(eq(collectionEntry.userId, ctx.userId), eq(collectionEntry.status, 'active'))).all();
}
