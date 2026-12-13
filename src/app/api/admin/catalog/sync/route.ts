import { APIError } from 'better-auth/api';
import { z } from 'zod';
import { errorCode } from '@/app/_lib/errors';
import { readUpload } from '@/app/_lib/upload';
import { requireAdmin } from '../../../../../core/auth/context';
import { runCatalogSyncNow } from '../../../../../core/catalog/admin';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// `{ "gameId": "…" }` braucht wenige Bytes; die Grenze greift vor dem Parsen.
const SYNC_MAX_BYTES = 1024;
// Admin-Abgleich (Upload-Vertrag wie /api/restore): Sitzung, Admin, Herkunft, Kontokennung, JSON, Byte-Grenze, dann Parsen.
export async function POST(req: Request): Promise<Response> {
  try {
    const { ctx: admin, body: bytes } = await readUpload(req, { auth: requireAdmin, type: 'application/json', maxBytes: SYNC_MAX_BYTES, invalidCode: 'BAD_REQUEST' });
    const body = z.strictObject({ gameId: z.string().min(1) }).safeParse(JSON.parse(new TextDecoder().decode(bytes)));
    if (!body.success) return Response.json({ error: { code: 'BAD_REQUEST' } }, { status: 400 });
    const result = await runCatalogSyncNow(admin, body.data.gameId);
    if (result.status === 'ok') return Response.json({ result: result.result });
    if (result.status === 'skipped') return Response.json({ reason: result.reason }, { status: result.reason === 'running' ? 409 : 503 });
    const status = result.error.code === 'DB_BUSY' ? 503 : result.error.code === 'SOURCE_FETCH' ? 502 : 500;
    return Response.json({ error: status === 500 ? { code: result.error.code } : result.error }, { status });
  } catch (error) {
    const code = errorCode(error);
    if (code) return Response.json({ error: { code } }, { status: (error as APIError).statusCode });
    if (error instanceof SyntaxError) return Response.json({ error: { code: 'BAD_REQUEST' } }, { status: 400 });
    if ((error as { code?: string }).code?.startsWith('SQLITE_BUSY')) return Response.json({ error: { code: 'DB_BUSY' } }, { status: 503 });
    return Response.json({ error: { code: 'INTERNAL' } }, { status: 500 });
  }
}
