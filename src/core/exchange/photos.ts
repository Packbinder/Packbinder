import { z } from 'zod';
import type { UserContext } from '../auth/types';
import { getRuntime } from '../runtime';
import { holdPhotoFiles, withAccountPhotoLock } from '../images/photo-lock';
import { readImage, userPhotoRel } from '../images/store';
import { checkPhoto, PHOTO_LIMITS, storePhoto } from '../collection/photos';
import * as repo from '../collection/repo/photos';
import { collectionTransaction } from '../collection/transaction';
import { fail } from '../collection/rules';
import { readZip, ZipError, zipStream } from './zip';

// Fotos exportieren und wiederherstellen (Spec Bilder B4): ZIP mit `photos.json` (alte Posten-ID, Dateiname) und den Dateien.
// Zusammen so viel, wie der größte erlaubte Bestand exportiert (2.000 × 1,5 MB) plus 1 MiB für `photos.json` (Codeprüfung 02.11.2026);
// mit dem Aufschlag der Upload-Route bleibt das unter der 4-GiB-Grenze eines ZIP ohne ZIP64.
export const PHOTO_ZIP_LIMITS = { files: PHOTO_LIMITS.perAccount + 1, fileBytes: PHOTO_LIMITS.bytes, totalBytes: PHOTO_LIMITS.perAccount * PHOTO_LIMITS.bytes + 1024 ** 2, nameBytes: 120 };
const manifestSchema = z.strictObject({ format: z.literal('packbinder-photos'), version: z.literal(1),
  photos: z.array(z.strictObject({ entryId: z.string().min(1).max(100), file: z.string().regex(/^[A-Za-z0-9._-]{1,120}\.webp$/) })).max(PHOTO_LIMITS.perAccount) });

/**
 * Das ZIP der eigenen Fotos als Strom; nur Fotos dieses Kontos, je Datei erst beim Schreiben gelesen. Die Zeilen liest der Export
 * unter der Kontosperre und hält ihre Dateien fest, bis das ZIP fertig oder abgebrochen ist. Fehlt trotzdem eine Datei, bricht der
 * Strom mit Fehler ab; ein unvollständiges ZIP entsteht nie.
 */
export function photoArchive(ctx: UserContext): ReadableStream<Uint8Array> {
  const { dataDir } = getRuntime().config;
  async function* files() {
    const { rows, release } = await withAccountPhotoLock(ctx.userId, async () => {
      const rows = collectionTransaction(ctx, scoped => repo.photoRows(scoped));
      return { rows, release: holdPhotoFiles(rows.map(r => userPhotoRel(ctx.userId, r.entryId, r.hash))) };
    });
    try {
      yield { name: 'photos.json', data: Buffer.from(JSON.stringify({ format: 'packbinder-photos', version: 1, photos: rows.map(r => ({ entryId: r.entryId, file: `${r.entryId}.webp` })) })) };
      for (const row of rows) {
        const data = await readImage(dataDir, userPhotoRel(ctx.userId, row.entryId, row.hash));
        if (!data) throw new Error(`Foto ${row.entryId} fehlt, Export abgebrochen`);
        yield { name: `${row.entryId}.webp`, data };
      }
    } finally { release(); }
  }
  const parts = zipStream(files());
  return new ReadableStream({
    async pull(controller) { const next = await parts.next(); if (next.done) controller.close(); else controller.enqueue(next.value); },
    async cancel() { await parts.return(undefined); },
  });
}

/**
 * #100: Ein Foto-ZIP schreibt bis zu gut 3 GiB nach `DATA_DIR/tmp`. Höchstens ein laufender Upload je Konto und zwei auf der Instanz, sonst
 * `UPLOAD_BUSY` (429); die Route nimmt den Platz vor der Temp-Datei und gibt ihn danach mit der gelieferten Funktion frei. Gesamtfrist je Upload
 * `PHOTO_UPLOAD_DEADLINE_MS`. Zustand an `globalThis` wie die Sperren der Anmeldung: Next.js bündelt Routen getrennt.
 */
export const PHOTO_UPLOAD_DEADLINE_MS = 30 * 60_000;
const PHOTO_UPLOADS_MAX = 2;
const uploadsKey = Symbol.for('packbinder.exchange.photo-uploads');
const uploadState = globalThis as typeof globalThis & { [uploadsKey]?: Set<string> };
export function takePhotoUpload(userId: string): () => void {
  const running = uploadState[uploadsKey] ??= new Set();
  if (running.has(userId) || running.size >= PHOTO_UPLOADS_MAX) fail('UPLOAD_BUSY');
  running.add(userId); let released = false;
  return () => { if (!released) { released = true; running.delete(userId); } };
}

/** Offene Fotos nach dem Wiederherstellen: so viele Posten warten noch auf ihr Foto. */
export function pendingPhotoRestore(ctx: UserContext): number {
  return collectionTransaction(ctx, scoped => repo.restoreMapping(scoped).length);
}
/** „Fotos verwerfen“: die Abbildung fällt weg, ohne Fotos zu übernehmen. */
export function discardPhotoRestore(ctx: UserContext): void {
  collectionTransaction(ctx, scoped => repo.removeRestoreMapping(scoped));
}

/**
 * Zweiter Schritt des Wiederherstellens: prüft das ZIP vollständig (Anzahl, Größen, entpackte Größe, jede Datei WebP ohne
 * EXIF/XMP), dann übernimmt es nur Fotos, deren neuer Posten noch keines hat. Wiederholbar; erledigte Abbildungen fallen weg.
 */
export async function restorePhotos(ctx: UserContext, zipPath: string): Promise<{ restored: number; skipped: number; open: number }> {
  let zip: Awaited<ReturnType<typeof readZip>>;
  try { zip = await readZip(zipPath, PHOTO_ZIP_LIMITS); } catch (error) { if (error instanceof ZipError) fail(error.code); throw error; }
  try {
    if (!zip.names.includes('photos.json')) fail('INVALID_PHOTOS');
    let manifest: z.infer<typeof manifestSchema>;
    try { manifest = manifestSchema.parse(JSON.parse((await zip.read('photos.json')).toString('utf8'))); }
    catch (error) { if (error instanceof ZipError) fail(error.code); return fail('INVALID_PHOTOS'); }
    const names = new Set(zip.names);
    // Erster Durchlauf ohne Schreiben: jede genannte Datei muss ein gültiges Foto sein.
    for (const photo of manifest.photos) {
      if (!names.has(photo.file)) continue;
      try { checkPhoto(await zip.read(photo.file)); } catch (error) { if (error instanceof ZipError) fail(error.code); throw error; }
    }
    const mapping = new Map(collectionTransaction(ctx, scoped => repo.restoreMapping(scoped)).map(r => [r.oldEntryId, r.newEntryId]));
    const done: string[] = []; let restored = 0; let skipped = 0;
    for (const photo of manifest.photos) {
      const target = mapping.get(photo.entryId);
      if (!target || !names.has(photo.file)) { skipped++; continue; }
      if (await storePhoto(ctx, target, await zip.read(photo.file), { rate: false, ifMissing: true })) restored++;
      else skipped++;
      done.push(photo.entryId);
    }
    collectionTransaction(ctx, scoped => repo.removeRestoreMapping(scoped, done));
    return { restored, skipped, open: pendingPhotoRestore(ctx) };
  } finally { await zip.close(); }
}
