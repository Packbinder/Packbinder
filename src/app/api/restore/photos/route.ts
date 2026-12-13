import { join } from 'node:path';
import { jsonResult, readUploadToFile, reject } from '@/app/_lib/upload';
import type { UserContext } from '@/core/auth/context';
import { pendingPhotoRestore, PHOTO_UPLOAD_DEADLINE_MS, PHOTO_ZIP_LIMITS, restorePhotos, takePhotoUpload } from '@/core/exchange/photos';
import { getRuntime } from '@/core/runtime';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// „Fotos wiederherstellen“ (Spec Bilder B4): das ZIP als roher Körper, gestreamt in eine Temp-Datei, dann vollständig geprüft.
// Nur bei offenem Wiederherstellen, vor dem Lesen (Security-Check TCG-5). Die Grenze bleibt fest: Ein vollständiges Archiv nach einer
// Teilübernahme darf mehr Fotos enthalten, als noch offen sind (Gegenlesen PR #96). Dazu (Issue 100): ein Upload je Konto und zwei auf der
// Instanz (`takePhotoUpload`, vor der Temp-Datei), freier Platz über `IMAGE_MIN_FREE_MB` vor und während des Schreibens, Gesamtfrist.
export async function POST(req: Request): Promise<Response> {
  let release: (() => void) | undefined;
  const precheck = (ctx: UserContext) => { if (!pendingPhotoRestore(ctx)) reject('CONFLICT', 'CONFLICT'); release = takePhotoUpload(ctx.userId); };
  return jsonResult(async () => {
    try {
      const { config } = getRuntime();
      const { ctx, path, dispose } = await readUploadToFile(req, { type: 'application/zip', maxBytes: PHOTO_ZIP_LIMITS.totalBytes + 64 * 1024 * 1024, precheck, invalidCode: 'INVALID_PHOTOS',
        minFreeBytes: config.imageMinFreeMb * 1024 * 1024, deadlineMs: PHOTO_UPLOAD_DEADLINE_MS }, join(config.dataDir, 'tmp'));
      try { return await restorePhotos(ctx, path); } finally { await dispose(); }
    } finally { release?.(); }
  });
}
