import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { ulid } from 'ulidx';
import { assertAdmin } from '../auth/admin';
import type { UserContext } from '../auth/types';
import { catalogSharedPhoto } from '../db/schema/catalog';
import { runInTransaction } from '../db/tx';
import * as repo from '../collection/repo/photos';
import { refuseIfSpaceLow } from '../collection/photos';
import { takeRate } from '../collection/repo/store';
import { collectionConfig, fail } from '../collection/rules';
import { collectionTransaction } from '../collection/transaction';
import { currentRuntime, getRuntime } from '../runtime';
import { referencedSharedFiles, sharedPhotoPage } from '../userdata/instance/photo-release';
import { sharedPhoto } from './catalog';
import { withAccountPhotoLock, withPhotoSweepLock } from './photo-lock';
import { listImages, publishImage, readImage, removeImage, userPhotoRel } from './store';

/** Das Aufräumen lässt unverwiesene Kopien so lange stehen (Schutz neben der Sperre). */
export const SHARED_SWEEP_MIN_AGE_MS = 10 * 60_000;
/**
 * Antrag auf Freigabe des eigenen Fotos eines Postens (Karte oder Sealed) als Katalogbild (Spec Bilder B1d (1)), nur mit der Erklärung, die
 * Rechte am Foto zu haben. Die feste Version entsteht sofort als eigene Kopie `images/shared/<itemId>/<hash>.webp`; bestätigt wird
 * genau diese Datei, ein späterer Tausch des eigenen Fotos ändert sie nicht. Übernommen wird nur ein abgeschlossener Stand: die
 * gelesenen Bytes haben den Hash der Zeile, und die Zeile zeigt beim Eintragen des Antrags noch auf ihn. Die Kopie wird exklusiv
 * veröffentlicht und nie überschrieben (`publishImage`). Lesen, Kopieren und Eintragen unter der Kontosperre, das Aufräumen danach.
 */
export async function requestPhotoRelease(ctx: UserContext, entryId: string, rights: boolean): Promise<{ itemId: string }> {
  if (rights !== true) fail('RIGHTS_REQUIRED');
  const { db, config } = getRuntime();
  try {
    return await withAccountPhotoLock(ctx.userId, async () => {
      // #100: Jeder Antrag legt eine Kopie an; er zählt deshalb gegen die Stundengrenze der Fotos (nach den Prüfungen, in derselben Transaktion) und braucht freien Platz.
      await refuseIfSpaceLow();
      const subject = collectionTransaction(ctx, scoped => {
        const found = repo.releaseSubject(scoped, entryId); if (!found) fail('NOT_FOUND');
        // Ein bestellter Posten ist noch nicht da: sein Foto taugt nicht als Katalogbild (Spec Bestellt §2).
        if (found.status === 'ordered') fail('ENTRY_NOT_ACTIVE');
        if (sharedPhoto(db, found.itemId)?.hash === found.hash) fail('ALREADY_SHARED');
        takeRate(scoped, 'photo', collectionConfig().photoLimitPerHour);
        return found;
      });
      const bytes = await readImage(config.dataDir, userPhotoRel(ctx.userId, entryId, subject.hash));
      if (!bytes || createHash('sha256').update(bytes).digest('hex') !== subject.hash) fail('NOT_FOUND');
      const file = `shared/${subject.itemId}/${subject.hash}.webp`;
      await publishImage(config.dataDir, file, bytes, subject.hash);
      collectionTransaction(ctx, scoped => {
        const current = repo.releaseSubject(scoped, entryId);
        if (current?.hash !== subject.hash) fail('NOT_FOUND');
        if (current.status === 'ordered') fail('ENTRY_NOT_ACTIVE');
        repo.upsertRelease(scoped, { id: ulid(), itemId: subject.itemId, hash: subject.hash, file, createdAt: new Date().toISOString() });
      });
      return { itemId: subject.itemId };
    });
  } finally { await sweepSharedPhotos(); }
}
/** Offene Anträge des eigenen Kontos (für „Freigabe beantragt“ am Posten). */
export function ownPhotoReleases(ctx: UserContext): Map<string, string> {
  return new Map(collectionTransaction(ctx, scoped => repo.ownReleases(scoped)).map(r => [r.itemId, r.hash]));
}

/**
 * Entfernt Dateien unter `images/shared/`, auf die weder ein Antrag noch ein freigegebenes Foto zeigt, und erst ab
 * `SHARED_SWEEP_MIN_AGE_MS`. Liest die Verweise und löscht unter der Aufräumsperre, die alle Kontosperren (Anträge) ausschließt.
 */
export async function sweepSharedPhotos(): Promise<number> {
  const runtime = currentRuntime(); if (!runtime) return 0;
  return withPhotoSweepLock(async () => {
    const keep = referencedSharedFiles(runtime.db); let removed = 0;
    for (const file of await listImages(runtime.config.dataDir, 'shared')) {
      if (keep.has(file.rel) || Date.now() - file.mtimeMs < SHARED_SWEEP_MIN_AGE_MS) continue;
      await removeImage(runtime.config.dataDir, file.rel); removed++;
    }
    return removed;
  });
}

/** Verwaltung: freigegebene Fotos (neueste zuerst) und Entfernen; die Kopie gehört der Instanz, ein Urheber steht nirgends. */
export async function sharedPhotosAdmin(admin: UserContext, limit = 100) {
  const { db } = getRuntime(); assertAdmin(db, admin); return sharedPhotoPage(db, limit);
}
/** Entfernt das freigegebene Foto; seine Kopie fällt gleich weg, wenn kein Antrag mehr auf sie zeigt (Aufräumsperre). */
export async function removeSharedPhoto(admin: UserContext, itemId: string): Promise<void> {
  const runtime = getRuntime();
  await withPhotoSweepLock(async () => {
    const file = runInTransaction(runtime.db, tx => {
      assertAdmin(tx, admin);
      const row = tx.select({ file: catalogSharedPhoto.file }).from(catalogSharedPhoto).where(eq(catalogSharedPhoto.itemId, itemId)).get(); if (!row) fail('NOT_FOUND');
      tx.delete(catalogSharedPhoto).where(eq(catalogSharedPhoto.itemId, itemId)).run(); return row.file;
    });
    if (!referencedSharedFiles(runtime.db).has(file)) await removeImage(runtime.config.dataDir, file);
  });
  await sweepSharedPhotos();
}
