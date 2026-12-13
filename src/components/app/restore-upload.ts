import type { ActionResult } from '@/app/_lib/errors';
import { SCOPE_HEADER } from '@/app/_lib/scope-header';

export type RestoreResult = ActionResult<{ warnings: string[]; wishlistDropped?: number }>;
const CODE = /^[A-Z][A-Z0-9_]*$/;

/**
 * Wiederherstellen über `POST /api/restore` (Plan M5, C1): der rohe Datei-Körper als `application/json`, kein Multipart.
 * Eine Datei über der Grenze wird gar nicht erst gesendet (Review Focus 3); der Server prüft trotzdem selbst. Die
 * Kontokennung der Seite geht mit, damit ein Tab eines anderen Kontos nie in diese Sitzung einspielt.
 */
export async function uploadRestore(file: File, maxBytes: number, scope: string, fetchImpl: typeof fetch = fetch): Promise<RestoreResult> {
  if (file.size > maxBytes) return { ok: false, code: 'TOO_LARGE' };
  try {
    const res = await fetchImpl('/api/restore', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', [SCOPE_HEADER]: scope }, body: file });
    const body = await res.json() as RestoreResult;
    if (body.ok === true && Array.isArray(body.data?.warnings)) return { ok: true, data: { warnings: body.data.warnings, ...(body.data.wishlistDropped ? { wishlistDropped: body.data.wishlistDropped } : {}) } };
    if (body.ok === false && CODE.test(body.code)) return { ok: false, code: body.code, ...(body.details ? { details: body.details } : {}) };
  } catch { /* Netz- oder Formatfehler: unten `unknown` */ }
  return { ok: false, code: 'unknown' };
}
