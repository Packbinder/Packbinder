import { createHash } from 'node:crypto';
import type { UserContext } from '../auth/types';
import { currentRuntime, getRuntime } from '../runtime';
import { webpProblem } from '../images/webp';
import { listImages, publishImage, readImage, removeImage, removeImageDir, userPhotoRel } from '../images/store';
import * as repo from './repo/photos';
import { takeRate } from './repo/store';
import { collectionConfig, fail } from './rules';
import { collectionTransaction } from './transaction';
import { sweepSharedPhotos } from '../images/shared';
import { imageSpaceLow } from '../images/catalog';
import { photoFileHeld, withAccountPhotoLock, withPhotoSweepLock } from '../images/photo-lock';

/** Grenzen eigener Fotos (Spec Bilder B4): je Datei 1,5 MB, je Konto 2.000; je Stunde `PHOTO_LIMIT_PER_HOUR`. */
export const PHOTO_LIMITS = { bytes: 1_572_864, perAccount: 2000 };
/** Das Aufräumen lässt unverwiesene Dateien eines vorhandenen Postens so lange stehen (Schutz neben der Sperre). */
export const PHOTO_SWEEP_MIN_AGE_MS = 10 * 60_000;
const dataDir = () => getRuntime().config.dataDir;

/** Prüft Größe und Inhalt (WebP ohne EXIF/XMP); wirft `TOO_LARGE`, `INVALID_PHOTO` oder `PHOTO_METADATA`. */
export function checkPhoto(bytes: Uint8Array): void {
  if (bytes.byteLength > PHOTO_LIMITS.bytes) fail('TOO_LARGE');
  const problem = webpProblem(bytes); if (problem) fail(problem);
}

/**
 * Foto eines eigenen Postens speichern oder ersetzen. Jeder Stand ist eine eigene, unveränderliche Datei unter seinem Hash; die Zeile
 * zeigt erst auf sie, wenn sie vollständig geschrieben ist. Bis dahin bleiben alte Zeile und alte Datei; ein Fehler verwirft nur den
 * neuen Stand, die alte Datei fällt erst nach dem Umschalten weg. Alles unter der Kontosperre (`photo-lock.ts`).
 */
export async function savePhoto(ctx: UserContext, entryId: string, bytes: Uint8Array): Promise<{ hash: string }> {
  return (await storePhoto(ctx, entryId, bytes, { rate: true }))!;
}
/**
 * `rate: false` nur für „Fotos wiederherstellen“: die Stundengrenze gilt dort nicht, die Grenze je Konto schon. `ifMissing`: nur, wenn
 * der Posten unter der Kontosperre noch kein Foto hat, sonst `null` (Wiederherstellen überschreibt nie einen neueren Upload).
 */
export async function storePhoto(ctx: UserContext, entryId: string, bytes: Uint8Array, opts: { rate: boolean; ifMissing?: boolean }): Promise<{ hash: string } | null> {
  checkPhoto(bytes);
  const hash = createHash('sha256').update(bytes).digest('hex'); const file = userPhotoRel(ctx.userId, entryId, hash);
  const allowed = (scoped: UserContext) => {
    if (!repo.ownEntry(scoped, entryId)) fail('NOT_FOUND');
    if (!repo.photoRow(scoped, entryId) && repo.photoCount(scoped) >= PHOTO_LIMITS.perAccount) fail('PHOTO_LIMIT');
  };
  return withAccountPhotoLock(ctx.userId, async () => {
    // #100: Bei wenig Platz kein neuer Stand, auch beim Wiederherstellen; vor dem Zählen, damit die Stundengrenze nicht leidet.
    await refuseIfSpaceLow();
    if (!collectionTransaction(ctx, scoped => {
      allowed(scoped); if (opts.ifMissing && repo.photoRow(scoped, entryId)) return false;
      if (opts.rate) takeRate(scoped, 'photo', collectionConfig().photoLimitPerHour); return true;
    })) return null;
    let previous: string | undefined;
    try {
      await publishImage(dataDir(), file, bytes, hash);
      previous = collectionTransaction(ctx, scoped => {
        allowed(scoped); const old = repo.photoRow(scoped, entryId)?.hash;
        if (!repo.upsertPhoto(scoped, entryId, { hash, bytes: bytes.byteLength, createdAt: new Date().toISOString() })) fail('NOT_FOUND');
        return old;
      });
    } catch (error) {
      // Nur der neue Stand fällt weg, und nur, wenn keine Zeile auf ihn zeigt.
      await removeUnreferenced(ctx, entryId, hash).catch(() => {});
      throw error;
    }
    if (previous && previous !== hash) await removeUnreferenced(ctx, entryId, previous);
    return { hash };
  });
}
/** Freiplatz unter `IMAGE_MIN_FREE_MB`: eigene Fotos und ihre Kopien entstehen nicht (`LOW_SPACE`, 507; #100), wie Katalogbilder nicht laden. */
export async function refuseIfSpaceLow(): Promise<void> {
  const { config } = getRuntime();
  if (await imageSpaceLow(config.dataDir, config.imageMinFreeMb)) fail('LOW_SPACE');
}
/** Unter der Kontosperre: löscht einen Stand nur, wenn keine Zeile auf ihn zeigt und kein Export ihn liest. */
async function removeUnreferenced(ctx: UserContext, entryId: string, hash: string): Promise<void> {
  const file = userPhotoRel(ctx.userId, entryId, hash);
  if (photoFileHeld(file) || collectionTransaction(ctx, scoped => repo.photoRow(scoped, entryId)?.hash) === hash) return;
  await removeImage(dataDir(), file);
}

/** Foto nur an den Eigentümer, mit Hash als ETag. */
export async function photoFile(ctx: UserContext, entryId: string): Promise<{ bytes: Buffer; etag: string } | null> {
  const row = collectionTransaction(ctx, scoped => repo.photoRow(scoped, entryId));
  if (!row) return null;
  const bytes = await readImage(dataDir(), userPhotoRel(ctx.userId, entryId, row.hash));
  return bytes ? { bytes, etag: `"${row.hash}"` } : null;
}

export async function deletePhoto(ctx: UserContext, entryId: string): Promise<void> {
  await withAccountPhotoLock(ctx.userId, async () => {
    const hash = collectionTransaction(ctx, scoped => { const row = repo.photoRow(scoped, entryId); if (row) repo.removePhoto(scoped, entryId); return row?.hash; });
    if (!hash) fail('NOT_FOUND');
    await removeUnreferenced(ctx, entryId, hash);
  });
}

/** Adressen der Fotos einer Seite (`/api/photos/<entryId>`), nur eigene Posten. */
export function photoPaths(ctx: UserContext, entryIds: readonly string[]): Map<string, string> {
  return new Map(collectionTransaction(ctx, scoped => repo.photoRows(scoped, entryIds)).map(row => [row.entryId, `/api/photos/${encodeURIComponent(row.entryId)}?v=${row.hash.slice(0, 12)}`]));
}

/**
 * Entfernt Dateien ohne Foto-Zeile (gelöschte oder zusammengelegte Posten, liegengebliebene Stände); die Zeilen fallen per
 * Fremdschlüssel weg. Liest die Zeilen und löscht unter der Aufräumsperre, die alle Kontosperren ausschließt. Dateien eines
 * vorhandenen Postens erst ab `PHOTO_SWEEP_MIN_AGE_MS`; Dateien eines entfernten Postens sofort, auf ihn zeigt nie wieder eine Zeile.
 */
export async function sweepPhotos(ctx: UserContext): Promise<number> {
  // Ohne laufende App (Befehle, Kern-Tests mit eigener Datenbank) gibt es keinen Fotoordner zu pflegen.
  const runtime = currentRuntime(); if (!runtime) return 0;
  const dir = `user/${ctx.userId}` as const;
  return withPhotoSweepLock(async () => {
    const keep = new Set(collectionTransaction(ctx, scoped => repo.photoRows(scoped)).map(row => userPhotoRel(ctx.userId, row.entryId, row.hash)));
    let removed = 0;
    for (const file of await listImages(runtime.config.dataDir, dir)) {
      if (keep.has(file.rel) || photoFileHeld(file.rel)) continue;
      const entryId = file.rel.slice(dir.length + 1).split('.')[0];
      if (Date.now() - file.mtimeMs < PHOTO_SWEEP_MIN_AGE_MS && collectionTransaction(ctx, scoped => repo.ownEntry(scoped, entryId))) continue;
      await removeImage(runtime.config.dataDir, file.rel); removed++;
    }
    return removed;
  });
}

/** Konto löschen: alle Fotos des Kontos (die Zeilen löscht das Register). */
export async function removeAccountPhotos(userId: string): Promise<void> {
  await withAccountPhotoLock(userId, () => removeImageDir(dataDir(), `user/${userId}`));
  // Offene Anträge fallen mit dem Konto; freigegebene Fotos bleiben (Instanzdaten ohne Urheber, Spec Bilder B1d (1)).
  await sweepSharedPhotos();
}
