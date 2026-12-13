import { readUpload, jsonResult } from '@/app/_lib/upload';
import { restoreCollection } from '@/core/exchange/restore';
import { getRuntime } from '@/core/runtime';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Wiederherstellen (Plan M5, C1): roher Datei-Körper als application/json per fetch, kein Multipart; Codes aus M4d.
export async function POST(req: Request): Promise<Response> {
  return jsonResult(async () => {
    const { ctx, body } = await readUpload(req, { type: 'application/json', maxBytes: getRuntime().config.restoreMaxBytes, invalidCode: 'INVALID_EXPORT' });
    return restoreCollection(ctx, body);
  });
}
