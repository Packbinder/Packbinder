import { and, desc, eq, gte, isNull, lte, min, sql } from 'drizzle-orm';
import type { UserContext } from '../../auth/types';
import { getRuntime } from '../../runtime';
import { collectionSnapshot } from '../../db/schema/pricing';
import { catalogGame } from '../../db/schema/catalog';
import { IMPORTED_SOURCE } from '../imported';
export function snapshots(ctx: UserContext, filter: { from: string; to: string; gameId?: string; kind?: 'card' | 'sealed' }) {
  return (ctx.db ?? getRuntime().db).select({ snapshot: collectionSnapshot }).from(collectionSnapshot)
    .innerJoin(catalogGame, and(eq(catalogGame.id, collectionSnapshot.gameId), eq(catalogGame.enabled, true)))
    .where(and(eq(collectionSnapshot.userId, ctx.userId), gte(collectionSnapshot.day, filter.from), lte(collectionSnapshot.day, filter.to),
      filter.gameId ? eq(collectionSnapshot.gameId, filter.gameId) : undefined, filter.kind ? eq(collectionSnapshot.kind, filter.kind) : undefined))
    .orderBy(collectionSnapshot.day, collectionSnapshot.gameId, collectionSnapshot.kind).all().map(row => row.snapshot);
}
/** Monate mit Tagesständen (JJJJ-MM), neueste zuerst, nur eingeschaltete Spiele; Auswahl des Rückblicks. */
export function snapshotMonths(ctx: UserContext): string[] {
  const month = sql<string>`substr(${collectionSnapshot.day}, 1, 7)`;
  return (ctx.db ?? getRuntime().db).selectDistinct({ month }).from(collectionSnapshot)
    .innerJoin(catalogGame, and(eq(catalogGame.id, collectionSnapshot.gameId), eq(catalogGame.enabled, true)))
    .where(eq(collectionSnapshot.userId, ctx.userId)).orderBy(desc(month)).all().map(row => row.month);
}

/**
 * Tage mit Tagesständen des Kontos über alle Spiele und der erste eigene Tag (ohne übernommenen Wertverlauf), für den Import des Wertverlaufs
 * (Spec Karten §3): bestehende Tage bleiben, geschrieben wird nur davor.
 */
export function snapshotDayState(ctx: UserContext): { days: Set<string>; firstOwn: string | null } {
  const db = ctx.db ?? getRuntime().db;
  const days = new Set(db.selectDistinct({ day: collectionSnapshot.day }).from(collectionSnapshot).where(eq(collectionSnapshot.userId, ctx.userId)).all().map(r => r.day));
  const own = db.select({ day: min(collectionSnapshot.day) }).from(collectionSnapshot)
    .where(and(eq(collectionSnapshot.userId, ctx.userId), isNull(sql`json_extract(${collectionSnapshot.sources}, ${`$.${IMPORTED_SOURCE}`})`))).get();
  return { days, firstOwn: own?.day ?? null };
}
/** Schreibt übernommene Tage ins Konto aus `ctx`: nur `origin = restored` und nur die reservierte Quelle, nie über einen bestehenden Tag. */
export function insertImportedSnapshots(ctx: UserContext, rows: Omit<typeof collectionSnapshot.$inferInsert, 'userId'>[]): void {
  const db = ctx.db ?? getRuntime().db;
  for (const row of rows) {
    if (row.origin !== 'restored' || Object.keys(row.sources).join() !== IMPORTED_SOURCE) throw Error('Ungültiger übernommener Tagesstand');
    db.insert(collectionSnapshot).values({ ...row, userId: ctx.userId }).run();
  }
}
