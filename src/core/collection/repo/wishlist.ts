import { and, count, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { UserContext } from '../../auth/types';
import { getRuntime } from '../../runtime';
import { user } from '../../db/schema/auth';
import { catalogGame, catalogItem, catalogSet } from '../../db/schema/catalog';
import { collectionEntry, wishlistItem } from '../../db/schema/collection';

// Wunschliste (Spec Wunschliste §1): jede Abfrage nennt das Konto.
const database = (ctx: UserContext) => ctx.db ?? getRuntime().db;
const of = (ctx: UserContext) => eq(wishlistItem.userId, ctx.userId);
export type WishRow = typeof wishlistItem.$inferSelect;
export type WishTraits = { variant: string | null; language: string | null };
export type NewWish = WishTraits & { id: string; itemId: string; note: string | null; createdAt: string };
const same = (traits: WishTraits) => and(traits.variant === null ? isNull(wishlistItem.variant) : eq(wishlistItem.variant, traits.variant),
  traits.language === null ? isNull(wishlistItem.language) : eq(wishlistItem.language, traits.language));

export function wishRow(ctx: UserContext, id: string): WishRow | undefined {
  return database(ctx).select().from(wishlistItem).where(and(of(ctx), eq(wishlistItem.id, id))).get();
}
export function wishlistCount(ctx: UserContext): number {
  return database(ctx).select({ n: count() }).from(wishlistItem).where(of(ctx)).get()?.n ?? 0;
}
export function findWish(ctx: UserContext, wish: WishTraits & { itemId: string }): WishRow | undefined {
  return database(ctx).select().from(wishlistItem).where(and(of(ctx), eq(wishlistItem.itemId, wish.itemId), same(wish))).get();
}
/** Wünsche zu den genannten Objekten (Stapel bis 500 IDs). */
export function wishRowsOfItems(ctx: UserContext, itemIds: readonly string[]): WishRow[] {
  const db = database(ctx); const out: WishRow[] = [];
  for (let i = 0; i < itemIds.length; i += 500) out.push(...db.select().from(wishlistItem).where(and(of(ctx), inArray(wishlistItem.itemId, itemIds.slice(i, i + 500)))).all());
  return out;
}
export function insertWish(ctx: UserContext, wish: NewWish): void {
  database(ctx).insert(wishlistItem).values({ ...wish, userId: ctx.userId }).run();
}
export function insertWishes(ctx: UserContext, wishes: readonly NewWish[]): void {
  for (const wish of wishes) insertWish(ctx, wish);
}
export function updateWishRow(ctx: UserContext, id: string, patch: WishTraits & { note: string | null; targetMinor: number | null; targetCurrency: string | null }): boolean {
  return database(ctx).update(wishlistItem).set(patch).where(and(of(ctx), eq(wishlistItem.id, id))).run().changes > 0;
}
export function deleteWishRow(ctx: UserContext, id: string): boolean {
  return database(ctx).delete(wishlistItem).where(and(of(ctx), eq(wishlistItem.id, id))).run().changes > 0;
}
export function deleteWishesOfItem(ctx: UserContext, itemId: string): number {
  return database(ctx).delete(wishlistItem).where(and(of(ctx), eq(wishlistItem.itemId, itemId))).run().changes;
}
/** Zeilen des Exports, ohne Konto. */
export function exchangeWishes(ctx: UserContext) {
  return database(ctx).select({ id: wishlistItem.id, itemId: wishlistItem.itemId, variant: wishlistItem.variant, language: wishlistItem.language, note: wishlistItem.note, createdAt: wishlistItem.createdAt, targetMinor: wishlistItem.targetMinor, targetCurrency: wishlistItem.targetCurrency })
    .from(wishlistItem).where(of(ctx)).all();
}
const inEnabledGame = eq(catalogGame.enabled, true);
/** Spiele mit mindestens einem Wunsch, für den Filter; abgeschaltete Spiele fehlen wie im Katalog. */
export function wishlistGames(ctx: UserContext): string[] {
  return database(ctx).selectDistinct({ id: catalogItem.gameId }).from(wishlistItem).innerJoin(catalogItem, eq(catalogItem.id, wishlistItem.itemId))
    .innerJoin(catalogGame, eq(catalogGame.id, catalogItem.gameId)).where(and(of(ctx), inEnabledGame)).all().map(r => r.id).sort();
}
/** Zeilen der Liste mit Objekt und Set; „im Bestand“ nur mit aktivem Posten. Sortiert und geteilt wird im Kern, weil der Preis mitsortiert. */
export function wishlistRows(ctx: UserContext, query: { gameId?: string; withTarget?: boolean }) {
  return database(ctx).select({ id: wishlistItem.id, itemId: wishlistItem.itemId, variant: wishlistItem.variant, language: wishlistItem.language, note: wishlistItem.note, createdAt: wishlistItem.createdAt, targetMinor: wishlistItem.targetMinor, targetCurrency: wishlistItem.targetCurrency,
    gameId: catalogItem.gameId, kind: catalogItem.kind, number: catalogItem.number, nameEn: catalogItem.nameEn, nameDe: catalogItem.nameDe, variants: catalogItem.variants, languages: catalogItem.languages,
    setId: catalogItem.setId, setCode: catalogSet.code, setNameEn: catalogSet.nameEn, setNameDe: catalogSet.nameDe,
    owned: sql<number>`EXISTS (SELECT 1 FROM ${collectionEntry} e WHERE e.user_id = ${ctx.userId} AND e.status = 'active' AND e.item_id = ${wishlistItem.itemId})` })
    .from(wishlistItem).innerJoin(catalogItem, eq(catalogItem.id, wishlistItem.itemId)).innerJoin(catalogGame, eq(catalogGame.id, catalogItem.gameId))
    .leftJoin(catalogSet, eq(catalogSet.id, catalogItem.setId))
    .where(and(of(ctx), inEnabledGame, query.gameId ? eq(catalogItem.gameId, query.gameId) : undefined, query.withTarget ? isNotNull(wishlistItem.targetMinor) : undefined)).orderBy(desc(wishlistItem.createdAt), desc(wishlistItem.id)).all();
}
/** Angaben für den Angebots-Link eines Wunsches. */
export function wishLinkDetails(ctx: UserContext, id: string) {
  return database(ctx).select({ itemId: wishlistItem.itemId, name: catalogItem.nameEn, gameId: catalogItem.gameId, country: user.country, language: wishlistItem.language })
    .from(wishlistItem).innerJoin(catalogItem, eq(catalogItem.id, wishlistItem.itemId)).innerJoin(user, eq(user.id, wishlistItem.userId))
    .where(and(of(ctx), eq(wishlistItem.id, id))).get();
}
