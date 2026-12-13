import { and, eq, inArray } from 'drizzle-orm';
import type { UserContext } from '../../auth/types';
import { getRuntime } from '../../runtime';
import { catalogItem } from '../../db/schema/catalog';
import { collectionEntry, importPending, orderImportKey, ownProduct } from '../../db/schema/collection';

// Bestellungen in „Zu klären“ (Spec Bestellungen §2): Schreibweg des Bestell-Imports in die Liste und die verarbeiteten Kennungen;
// Posten nur lesend für die Dublettenprüfung. Läuft nur in der einen Transaktion von `importPendingOrders`.
const database = (ctx: UserContext) => ctx.db ?? getRuntime().db;
/** Posten des Kontos (aktiv, geöffnet, verkauft, bestellt) mit den Namen ihres Objekts und dessen Spiel, Kaufdatum und Stückpreis. */
export type OrderEntry = { id: string; itemId: string | null; gameId: string | null; names: string[]; quantity: number; purchaseDate: string | null;
  purchaseMinor: number | null; purchaseCurrency: string; status: 'active' | 'opened' | 'sold' | 'ordered' };

/** Welche der Kennungen das Konto schon verarbeitet hat. */
export function knownOrderKeys(ctx: UserContext, keys: string[]): string[] {
  const db = database(ctx); const out: string[] = [];
  for (let i = 0; i < keys.length; i += 500)
    out.push(...db.select({ key: orderImportKey.key }).from(orderImportKey).where(and(eq(orderImportKey.userId, ctx.userId), inArray(orderImportKey.key, keys.slice(i, i + 500)))).all().map(r => r.key));
  return out;
}
export function addOrderImportKey(ctx: UserContext, key: string, createdAt: string): void {
  database(ctx).insert(orderImportKey).values({ userId: ctx.userId, key, createdAt }).run();
}
/** Neue Zeile der Liste „Zu klären“; der Eigentümer ist immer das Konto aus `ctx`. */
export function insertOrderPending(ctx: UserContext, row: typeof importPending.$inferInsert): void {
  database(ctx).insert(importPending).values({ ...row, userId: ctx.userId }).run();
}
export function orderDuplicateEntries(ctx: UserContext): OrderEntry[] {
  return database(ctx).select({ id: collectionEntry.id, itemId: collectionEntry.itemId, quantity: collectionEntry.quantity, purchaseDate: collectionEntry.purchaseDate,
    purchaseMinor: collectionEntry.purchaseMinor, purchaseCurrency: collectionEntry.purchaseCurrency, status: collectionEntry.status, itemGame: catalogItem.gameId, nameEn: catalogItem.nameEn, nameDe: catalogItem.nameDe, ownGame: ownProduct.gameId, ownName: ownProduct.name })
    .from(collectionEntry).leftJoin(catalogItem, eq(collectionEntry.itemId, catalogItem.id))
    .leftJoin(ownProduct, and(eq(collectionEntry.ownProductId, ownProduct.id), eq(ownProduct.userId, ctx.userId)))
    .where(and(eq(collectionEntry.userId, ctx.userId), inArray(collectionEntry.status, ['active', 'opened', 'sold', 'ordered']))).all()
    .map(e => ({ id: e.id, itemId: e.itemId, gameId: e.itemGame ?? e.ownGame, names: [e.nameEn, e.nameDe, e.ownName].filter((n): n is string => !!n),
      quantity: e.quantity, purchaseDate: e.purchaseDate, purchaseMinor: e.purchaseMinor, purchaseCurrency: e.purchaseCurrency, status: e.status }));
}
