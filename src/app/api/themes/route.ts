import { readUpload, jsonResult } from '@/app/_lib/upload';
import { THEME_FILE_MAX_BYTES } from '@/core/themes/format';
import { uploadTheme } from '@/core/themes/themes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Theme-Datei hochladen (Plan M5d, Upload-Vertrag): roher Körper als application/json, höchstens 16 KiB, vor dem Parsen
// geprüft; die Prüfung des Inhalts macht der Kern (parseTheme).
export async function POST(req: Request): Promise<Response> {
  return jsonResult(async () => {
    const { ctx, body } = await readUpload(req, { type: 'application/json', maxBytes: THEME_FILE_MAX_BYTES, invalidCode: 'THEME_INVALID' });
    return uploadTheme(ctx, body);
  });
}
