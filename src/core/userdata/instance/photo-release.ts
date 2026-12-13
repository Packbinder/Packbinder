import { and, asc, count, desc, eq, inArray, isNull, ne } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { catalogItem, catalogSharedPhoto } from '../../db/schema/catalog';
import { photoRelease } from '../../db/schema/collection';

// Fotofreigabe über Konten hinweg (Spec Bilder B1d (1)): Prüfende sehen Antrag, Objekt und Foto, nie das Konto dahinter.
export type OpenRelease = { id: string; itemId: string; gameId: string; kind: 'card' | 'sealed'; name: string; category: string | null; createdAt: string };
export function openReleases(tx: Db, exceptUserId: string | null, gameIds: string[]): OpenRelease[] {
  if (!gameIds.length) return [];
  return tx.select({ id: photoRelease.id, itemId: photoRelease.itemId, gameId: catalogItem.gameId, kind: catalogItem.kind, name: catalogItem.nameEn, category: catalogItem.category, createdAt: photoRelease.createdAt })
    .from(photoRelease).innerJoin(catalogItem, eq(catalogItem.id, photoRelease.itemId)).leftJoin(catalogSharedPhoto, eq(catalogSharedPhoto.itemId, photoRelease.itemId))
    .where(and(isNull(catalogSharedPhoto.itemId), inArray(catalogItem.gameId, gameIds), exceptUserId === null ? undefined : ne(photoRelease.userId, exceptUserId))).orderBy(asc(photoRelease.createdAt)).all();
}
export function openReleaseCount(tx: Db, exceptUserId: string | null, gameIds: string[]): number {
  if (!gameIds.length) return 0;
  return tx.select({ n: count() }).from(photoRelease).crossJoin(catalogItem).leftJoin(catalogSharedPhoto, eq(catalogSharedPhoto.itemId, photoRelease.itemId))
    .where(and(eq(catalogItem.id, photoRelease.itemId), isNull(catalogSharedPhoto.itemId), inArray(catalogItem.gameId, gameIds), exceptUserId === null ? undefined : ne(photoRelease.userId, exceptUserId))).get()!.n;
}
/** Intern für Bestätigen und Ausliefern: mit Eigentümer, der nie die Oberfläche erreicht. */
export function releaseById(tx: Db, id: string) {
  return tx.select({ id: photoRelease.id, userId: photoRelease.userId, itemId: photoRelease.itemId, hash: photoRelease.hash, file: photoRelease.file, gameId: catalogItem.gameId, shared: catalogSharedPhoto.itemId })
    .from(photoRelease).innerJoin(catalogItem, eq(catalogItem.id, photoRelease.itemId)).leftJoin(catalogSharedPhoto, eq(catalogSharedPhoto.itemId, photoRelease.itemId)).where(eq(photoRelease.id, id)).get();
}
/** Bestätigt: das Foto wird Instanzdaten ohne Urheber und ersetzt ein früheres; der Antrag fällt weg. */
export function acceptRelease(tx: Db, release: { id: string; itemId: string; hash: string; file: string }, now: string): void {
  tx.insert(catalogSharedPhoto).values({ itemId: release.itemId, hash: release.hash, file: release.file, confirmedAt: now })
    .onConflictDoUpdate({ target: catalogSharedPhoto.itemId, set: { hash: release.hash, file: release.file, confirmedAt: now } }).run();
  tx.delete(photoRelease).where(eq(photoRelease.id, release.id)).run();
}
/** Dateien, auf die ein Antrag oder ein freigegebenes Foto zeigt (Aufräumen von `images/shared/`). */
export function referencedSharedFiles(tx: Db): Set<string> {
  return new Set([...tx.select({ file: photoRelease.file }).from(photoRelease).all(), ...tx.select({ file: catalogSharedPhoto.file }).from(catalogSharedPhoto).all()].map(r => r.file));
}
export function sharedPhotoPage(tx: Db, limit: number) {
  const total = tx.select({ n: count() }).from(catalogSharedPhoto).get()!.n;
  const rows = tx.select({ itemId: catalogSharedPhoto.itemId, name: catalogItem.nameEn, gameId: catalogItem.gameId, confirmedAt: catalogSharedPhoto.confirmedAt })
    .from(catalogSharedPhoto).innerJoin(catalogItem, eq(catalogItem.id, catalogSharedPhoto.itemId)).orderBy(desc(catalogSharedPhoto.confirmedAt)).limit(limit).all();
  return { total, rows };
}

/** Ersetzungsanträge werden ausschließlich in der Verwaltung entschieden, ohne Eigentümerdaten. */
export function replacementReleases(tx: Db) {
  return tx.select({ id: photoRelease.id, itemId: photoRelease.itemId, name: catalogItem.nameEn })
    .from(photoRelease).innerJoin(catalogItem, eq(catalogItem.id, photoRelease.itemId))
    .innerJoin(catalogSharedPhoto, eq(catalogSharedPhoto.itemId, photoRelease.itemId))
    .orderBy(asc(photoRelease.createdAt)).limit(50).all();
}
export function rejectRelease(tx: Db, id: string): void { tx.delete(photoRelease).where(eq(photoRelease.id, id)).run(); }
