import type { ActionResult } from '@/app/_lib/errors';
import { SCOPE_HEADER } from '@/app/_lib/scope-header';
import type { CsvImportResult } from '@/core/exchange/csv-import';

const CODE = /^[A-Z][A-Z0-9_]*$/;
const MAX_BYTES = 5 * 1024 * 1024;

/**
 * Datei für „Zu klären“ (Spec CSV §1) über `POST /api/pending/import`: der rohe Körper als `text/csv`, kein Multipart. Der Browser schickt
 * sie für Vorschau und Übernehmen je einmal, gespeichert wird sie nie. Über der Grenze wird nichts gesendet; der Server prüft trotzdem selbst.
 */
export async function uploadPendingCsv(file: File, scope: string, choice: { mode: 'preview' | 'import'; game?: string; asNew?: boolean }, fetchImpl: typeof fetch = fetch): Promise<ActionResult<CsvImportResult>> {
  if (file.size > MAX_BYTES) return { ok: false, code: 'TOO_LARGE' };
  const query = new URLSearchParams({ mode: choice.mode, ...(choice.game ? { game: choice.game } : {}), ...(choice.asNew ? { new: '1' } : {}) });
  try {
    const res = await fetchImpl(`/api/pending/import?${query}`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'text/csv', [SCOPE_HEADER]: scope }, body: file });
    const body = await res.json() as ActionResult<CsvImportResult>;
    if (body.ok === true && body.data?.counts) return body;
    if (body.ok === false && CODE.test(body.code)) return { ok: false, code: body.code };
  } catch { /* Netz- oder Formatfehler: unten `unknown` */ }
  return { ok: false, code: 'unknown' };
}
