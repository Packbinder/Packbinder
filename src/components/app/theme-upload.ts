import type { ActionResult } from '@/app/_lib/errors';
import { SCOPE_HEADER } from '@/app/_lib/scope-header';
import { THEME_FILE_MAX_BYTES, type ContrastFailure } from '@/core/themes/format';

export type ThemeUploadResult = ActionResult<{ id: string; warnings: ContrastFailure[] }>;
const CODE = /^[A-Z][A-Z0-9_]*$/;

/**
 * Theme-Datei über `POST /api/themes` (Plan M5d, Upload-Vertrag): der rohe Datei-Körper als `application/json`. Eine Datei
 * über 16 KiB wird gar nicht erst gesendet; der Server prüft trotzdem selbst, vor dem Parsen. Die Kontokennung der Seite geht mit,
 * damit ein Tab eines anderen Kontos nie in diese Sitzung hochlädt.
 */
export async function uploadThemeFile(file: File, scope: string, fetchImpl: typeof fetch = fetch): Promise<ThemeUploadResult> {
  if (file.size > THEME_FILE_MAX_BYTES) return { ok: false, code: 'THEME_TOO_LARGE' };
  try {
    const res = await fetchImpl('/api/themes', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', [SCOPE_HEADER]: scope }, body: file });
    const body = await res.json() as ThemeUploadResult;
    if (body.ok === true && typeof body.data?.id === 'string' && Array.isArray(body.data.warnings)) return { ok: true, data: { id: body.data.id, warnings: body.data.warnings } };
    if (body.ok === false && CODE.test(body.code)) return { ok: false, code: body.code };
  } catch { /* Netz- oder Formatfehler: unten `unknown` */ }
  return { ok: false, code: 'unknown' };
}
