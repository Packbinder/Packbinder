import { readUpload, jsonResult } from '@/app/_lib/upload';
import { CSV_MAX_BYTES, importCsv } from '@/core/exchange/csv-import';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// CSV in „Zu klären“ (Spec CSV §1, Upload-Vertrag): roher Datei-Körper als text/csv, höchstens 5 MiB, vor dem Lesen geprüft. Wahl in der
// Adresse: `mode=import` schreibt, alles andere ist die Vorschau; `game` für Zeilen ohne Spiel; `new=1` nimmt gleiche Zeilen als neuen Vorgang.
export async function POST(req: Request): Promise<Response> {
  return jsonResult(async () => {
    const { ctx, body } = await readUpload(req, { type: 'text/csv', maxBytes: CSV_MAX_BYTES, invalidCode: 'CSV_INVALID' });
    const query = new URL(req.url).searchParams;
    return importCsv(ctx, body, { dryRun: query.get('mode') !== 'import', asNew: query.get('new') === '1', ...(query.get('game') ? { gameId: query.get('game')! } : {}) });
  });
}
