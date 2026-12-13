import type { ActionResult } from '@/app/_lib/errors';
import { SCOPE_HEADER } from '@/app/_lib/scope-header';

const CODE = /^[A-Z][A-Z0-9_]*$/;
/** Längste Kante nach dem Verkleinern (Spec Bilder B4). */
export const PHOTO_EDGE = 1200;
export function scaledSize(width: number, height: number, edge = PHOTO_EDGE): { width: number; height: number } {
  const factor = Math.min(1, edge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * factor)), height: Math.max(1, Math.round(height * factor)) };
}

/**
 * Verkleinert ein Foto im Browser auf höchstens 1200 px und schreibt es neu als WebP (`canvas`); dabei fallen EXIF- und GPS-Daten
 * weg (Spec Bilder B4). Kann der Browser kein WebP schreiben, `null`.
 */
export async function toWebp(file: Blob): Promise<Blob | null> {
  const bitmap = await createImageBitmap(file);
  try {
    const size = scaledSize(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas'); canvas.width = size.width; canvas.height = size.height;
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, size.width, size.height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', 0.85));
    return blob?.type === 'image/webp' ? blob : null;
  } finally { bitmap.close(); }
}

/** `POST /api/photos/<entryId>` mit Kontokennung; Codes wie bei Server Actions. */
export async function uploadPhoto(entryId: string, body: Blob, scope: string, fetchImpl: typeof fetch = fetch): Promise<ActionResult<{ hash: string }>> {
  try {
    const res = await fetchImpl(`/api/photos/${encodeURIComponent(entryId)}`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'image/webp', [SCOPE_HEADER]: scope }, body });
    const data = await res.json() as ActionResult<{ hash: string }>;
    if (data.ok === true && typeof data.data?.hash === 'string') return { ok: true, data: { hash: data.data.hash } };
    if (data.ok === false && CODE.test(data.code)) return { ok: false, code: data.code };
  } catch { /* Netz- oder Formatfehler */ }
  return { ok: false, code: 'unknown' };
}

/** `POST /api/restore/photos` (Spec Bilder B4) mit dem ZIP als rohem Körper. */
export async function uploadPhotoArchive(file: File, scope: string, fetchImpl: typeof fetch = fetch): Promise<ActionResult<{ restored: number; skipped: number; open: number }>> {
  try {
    const res = await fetchImpl('/api/restore/photos', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/zip', [SCOPE_HEADER]: scope }, body: file });
    const data = await res.json() as ActionResult<{ restored: number; skipped: number; open: number }>;
    if (data.ok === true && typeof data.data?.restored === 'number') return data;
    if (data.ok === false && CODE.test(data.code)) return { ok: false, code: data.code };
  } catch { /* Netz- oder Formatfehler */ }
  return { ok: false, code: 'unknown' };
}
