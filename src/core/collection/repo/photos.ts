import { and, count, eq, inArray } from 'drizzle-orm';
import type { UserContext } from '../../auth/types';
import { getRuntime } from '../../runtime';
import { collectionEntry, entryPhoto, photoRelease, photoRestore } from '../../db/schema/collection';
import { catalogItem } from '../../db/schema/catalog';

// Eigene Fotos und die ID-Abbildung beim Wiederherstellen (Spec Bilder B4): jede Abfrage nennt das Konto.
const database = (ctx: UserContext) => ctx.db ?? getRuntime().db;
export type PhotoRow = typeof entryPhoto.$inferSelect;
export function photoRow(ctx: UserContext, entryId: string): PhotoRow | undefined {
  return database(ctx).select().from(entryPhoto).where(and(eq(entryPhoto.userId, ctx.userId), eq(entryPhoto.entryId, entryId))).get();
}
/** Fotos zu Posten des Kontos (Stapel bis 500 IDs). */
export function photoRows(ctx: UserContext, entryIds?: readonly string[]): PhotoRow[] {
  const db = database(ctx);
  if (!entryIds) return db.select().from(entryPhoto).where(eq(entryPhoto.userId, ctx.userId)).all();
  const out: PhotoRow[] = [];
  for (let i = 0; i < entryIds.length; i += 500) out.push(...db.select().from(entryPhoto).where(and(eq(entryPhoto.userId, ctx.userId), inArray(entryPhoto.entryId, entryIds.slice(i, i + 500)))).all());
  return out;
}
export function photoCount(ctx: UserContext): number {
  return database(ctx).select({ n: count() }).from(entryPhoto).where(eq(entryPhoto.userId, ctx.userId)).get()?.n ?? 0;
}
export function ownEntry(ctx: UserContext, entryId: string): boolean {
  return Boolean(database(ctx).select({ id: collectionEntry.id }).from(collectionEntry).where(and(eq(collectionEntry.userId, ctx.userId), eq(collectionEntry.id, entryId))).get());
}
/** Legt das Foto eines eigenen Postens an oder ersetzt es; `false`, wenn der Posten nicht zum Konto gehört. */
export function upsertPhoto(ctx: UserContext, entryId: string, photo: { hash: string; bytes: number; createdAt: string }): boolean {
  const db = database(ctx);
  if (!ownEntry(ctx, entryId)) return false;
  db.insert(entryPhoto).values({ entryId, userId: ctx.userId, ...photo }).onConflictDoUpdate({ target: entryPhoto.entryId, set: photo, setWhere: eq(entryPhoto.userId, ctx.userId) }).run();
  return true;
}
export function removePhoto(ctx: UserContext, entryId: string): boolean {
  return database(ctx).delete(entryPhoto).where(and(eq(entryPhoto.userId, ctx.userId), eq(entryPhoto.entryId, entryId))).run().changes > 0;
}
export function restoreMapping(ctx: UserContext): { oldEntryId: string; newEntryId: string }[] {
  return database(ctx).select({ oldEntryId: photoRestore.oldEntryId, newEntryId: photoRestore.newEntryId }).from(photoRestore).where(eq(photoRestore.userId, ctx.userId)).all();
}
export function addRestoreMapping(ctx: UserContext, rows: readonly { oldEntryId: string; newEntryId: string }[]): void {
  const db = database(ctx); const createdAt = new Date().toISOString();
  for (const row of rows) {
    // Nur eigene neue Posten; die Datei nennt fremde IDs nie.
    if (!db.select({ id: collectionEntry.id }).from(collectionEntry).where(and(eq(collectionEntry.userId, ctx.userId), eq(collectionEntry.id, row.newEntryId))).get()) continue;
    db.insert(photoRestore).values({ userId: ctx.userId, ...row, createdAt }).onConflictDoNothing().run();
  }
}
export function removeRestoreMapping(ctx: UserContext, oldEntryIds?: readonly string[]): number {
  const db = database(ctx);
  if (!oldEntryIds) return db.delete(photoRestore).where(eq(photoRestore.userId, ctx.userId)).run().changes;
  let n = 0;
  for (let i = 0; i < oldEntryIds.length; i += 500) n += db.delete(photoRestore).where(and(eq(photoRestore.userId, ctx.userId), inArray(photoRestore.oldEntryId, oldEntryIds.slice(i, i + 500)))).run().changes;
  return n;
}

/** Foto eines eigenen Postens mit Katalogobjekt, Karte oder Sealed, das freigegeben werden kann (Spec Bilder B1d (1), Katalog korrigieren §5); sonst `undefined`. */
export function releaseSubject(ctx: UserContext, entryId: string): { itemId: string; hash: string; status: string } | undefined {
  return database(ctx).select({ itemId: catalogItem.id, hash: entryPhoto.hash, status: collectionEntry.status }).from(entryPhoto)
    .innerJoin(collectionEntry, and(eq(collectionEntry.id, entryPhoto.entryId), eq(collectionEntry.userId, ctx.userId)))
    .innerJoin(catalogItem, eq(catalogItem.id, collectionEntry.itemId))
    .where(and(eq(entryPhoto.userId, ctx.userId), eq(entryPhoto.entryId, entryId))).get();
}
/** Eigener Antrag je Objekt; ein neuer ersetzt den offenen Antrag desselben Kontos. */
export function upsertRelease(ctx: UserContext, row: { id: string; itemId: string; hash: string; file: string; createdAt: string }): void {
  database(ctx).insert(photoRelease).values({ ...row, userId: ctx.userId })
    .onConflictDoUpdate({ target: [photoRelease.userId, photoRelease.itemId], set: { id: row.id, hash: row.hash, file: row.file, createdAt: row.createdAt } }).run();
}
export function ownReleases(ctx: UserContext): { itemId: string; hash: string }[] {
  return database(ctx).select({ itemId: photoRelease.itemId, hash: photoRelease.hash }).from(photoRelease).where(eq(photoRelease.userId, ctx.userId)).all();
}
