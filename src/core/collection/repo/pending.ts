import { and, asc, count, eq } from 'drizzle-orm';
import type { UserContext } from '../../auth/types';
import { getRuntime } from '../../runtime';
import { importPending } from '../../db/schema/collection';

// Liste „Zu klären“ (Nachtrag Abgleich §2): Zeilen eines Konto-Imports, die nicht übernommen werden konnten. Geschrieben werden sie nur
// vom Import und vom Wiederherstellen (`writeRestored`); hier lesen und entfernen.
const database = (ctx: UserContext) => ctx.db ?? getRuntime().db;
export type PendingRow = typeof importPending.$inferSelect;
export function pendingRows(ctx: UserContext, offset: number, limit: number): PendingRow[] {
  return database(ctx).select().from(importPending).where(eq(importPending.userId, ctx.userId)).orderBy(asc(importPending.createdAt), asc(importPending.id)).limit(limit).offset(offset).all();
}
/** Offene Zeilen des Kontos, für die Obergrenze der Liste (Spec CSV §1). */
export function pendingCount(ctx: UserContext): number {
  return database(ctx).select({ n: count() }).from(importPending).where(eq(importPending.userId, ctx.userId)).get()!.n;
}
export function pendingRow(ctx: UserContext, id: string): PendingRow | undefined {
  return database(ctx).select().from(importPending).where(and(eq(importPending.id, id), eq(importPending.userId, ctx.userId))).get();
}
export function removePending(ctx: UserContext, id: string): boolean {
  return database(ctx).delete(importPending).where(and(eq(importPending.id, id), eq(importPending.userId, ctx.userId))).run().changes > 0;
}
