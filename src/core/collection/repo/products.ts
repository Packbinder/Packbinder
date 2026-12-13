import { and, asc, count, eq, isNotNull, or, sql } from 'drizzle-orm';
import { normalizeSearch } from '../../catalog/records';
import { ulid } from 'ulidx';
import type { UserContext } from '../../auth/types';
import { getRuntime } from '../../runtime';
import { user } from '../../db/schema/auth';
import { catalogGame, catalogItem } from '../../db/schema/catalog';
import { ownProduct, catalogConfirmation, collectionEntry } from '../../db/schema/collection';
import type { OwnProduct } from '../types';
const database = (ctx: UserContext) => ctx.db ?? getRuntime().db;
export function ownProducts(ctx: UserContext): OwnProduct[] { return database(ctx).select().from(ownProduct).where(eq(ownProduct.userId, ctx.userId)).all(); }
export function insertOwnProduct(ctx: UserContext, input: Omit<OwnProduct, 'id' | 'userId' | 'createdAt' | 'state' | 'promotedItemId' | 'restoredItem' | 'rejectedAt' | 'reviewHeldAt'>): OwnProduct {
  return database(ctx).insert(ownProduct).values({ ...input, id: `u_${ulid()}`, userId: ctx.userId, state: 'private', createdAt: new Date().toISOString() }).returning().get();
}
export function confirmationAccount(ctx: UserContext) {
  const db = database(ctx); const account = db.select({ createdAt: user.createdAt }).from(user).where(eq(user.id, ctx.userId)).get();
  return { createdAt: account?.createdAt ?? null, entries: db.select({ n: count() }).from(collectionEntry).where(and(eq(collectionEntry.userId, ctx.userId), eq(collectionEntry.status, 'active'))).get()!.n };
}
/** Eingeschaltete Spiele, in denen das Konto mindestens einen aktiven Posten hat; nur dort prüft es mit (Entscheid Oliver 23.10.2026). */
export function reviewGameIds(ctx: UserContext): string[] {
  const db = database(ctx); const mine = and(eq(collectionEntry.userId, ctx.userId), eq(collectionEntry.status, 'active'));
  const viaItem = db.selectDistinct({ id: catalogGame.id }).from(collectionEntry).innerJoin(catalogItem, eq(catalogItem.id, collectionEntry.itemId))
    .innerJoin(catalogGame, and(eq(catalogGame.id, catalogItem.gameId), eq(catalogGame.enabled, true))).where(mine).all();
  const viaOwn = db.selectDistinct({ id: catalogGame.id }).from(collectionEntry).innerJoin(ownProduct, eq(ownProduct.id, collectionEntry.ownProductId))
    .innerJoin(catalogGame, and(eq(catalogGame.id, ownProduct.gameId), eq(catalogGame.enabled, true))).where(mine).all();
  return [...new Set([...viaItem, ...viaOwn].map(row => row.id))].sort();
}
export function activeConfirmation(ctx: UserContext, subject: { kind: 'own_product' | 'candidate' | 'correction'; id: string }) {
  return database(ctx).select().from(catalogConfirmation).where(and(eq(catalogConfirmation.userId, ctx.userId), eq(catalogConfirmation.subjectKind, subject.kind), eq(catalogConfirmation.subjectId, subject.id))).get()?.revokedAt === null;
}
export function recordConfirmation(ctx: UserContext, subject: { kind: 'own_product' | 'candidate' | 'correction'; id: string }): void {
  database(ctx).insert(catalogConfirmation).values({ id: ulid(), userId: ctx.userId, subjectKind: subject.kind, subjectId: subject.id, createdAt: new Date().toISOString() })
    .onConflictDoUpdate({ target: [catalogConfirmation.userId, catalogConfirmation.subjectKind, catalogConfirmation.subjectId], set: { revokedAt: null, createdAt: new Date().toISOString() } }).run();
}
/** Gibt ein zurückgehaltenes eigenes Produkt des Kontos zur Prüfung (Spec Umzug §2.2); false, wenn es keines ist. */
export function releaseHeldOwnProduct(ctx: UserContext, id: string): boolean {
  return !!database(ctx).update(ownProduct).set({ reviewHeldAt: null })
    .where(and(eq(ownProduct.id, id), eq(ownProduct.userId, ctx.userId), isNotNull(ownProduct.reviewHeldAt))).returning({ id: ownProduct.id }).get();
}

const SIMILAR_MAX = 20;
/**
 * Katalogobjekte des Spiels, deren englischer oder deutscher Name nach `normalizeSearch` gleich dem Namen ist (höchstens 20; #101, Gegenlesen
 * PR #108). `name_search` ist der normierte englische Name, mit deutschem Namen durch ein Leerzeichen getrennt dahinter. Zwei Abfragen mit je
 * `LIMIT 20` und maskierten Platzhaltern: Name gleich oder am Anfang (kürzester englischer Name zuerst) und Name am Ende (kürzester deutscher
 * Name zuerst); so steht ein genauer Treffer vor längeren Namen mit demselben Anfang. Die genaue Gleichheit prüft danach JS. Katalogdaten,
 * keine Nutzerdaten; `ctx` nur für die Verbindung.
 */
export function similarCatalogItems(ctx: UserContext, gameId: string, name: string) {
  const db = database(ctx); const needle = normalizeSearch(name); const escaped = needle.replace(/[\\%_]/g, c => `\\${c}`);
  const columns = { id: catalogItem.id, gameId: catalogItem.gameId, kind: catalogItem.kind, nameEn: catalogItem.nameEn, nameDe: catalogItem.nameDe };
  const head = db.select(columns).from(catalogItem).where(and(eq(catalogItem.gameId, gameId), or(eq(catalogItem.nameSearch, needle),
    sql`${catalogItem.nameSearch} like ${`${escaped} %`} escape '\\'`))).orderBy(sql`length(${catalogItem.nameEn})`, asc(catalogItem.nameEn), asc(catalogItem.id)).limit(SIMILAR_MAX).all();
  const tail = db.select(columns).from(catalogItem).where(and(eq(catalogItem.gameId, gameId), isNotNull(catalogItem.nameDe),
    sql`${catalogItem.nameSearch} like ${`% ${escaped}`} escape '\\'`)).orderBy(sql`length(${catalogItem.nameDe})`, asc(catalogItem.nameEn), asc(catalogItem.id)).limit(SIMILAR_MAX).all();
  const seen = new Set<string>();
  return [...head, ...tail].filter(item => !seen.has(item.id) && seen.add(item.id) && [item.nameEn, item.nameDe].some(n => n && normalizeSearch(n) === needle))
    .slice(0, SIMILAR_MAX).map(item => ({ id: item.id, gameId: item.gameId, kind: item.kind, name: item.nameEn }));
}
