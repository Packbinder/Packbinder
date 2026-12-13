import { download } from '@/app/_lib/upload';
import { exportCollection } from '@/core/exchange/export';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Export als JSON (Plan M5, C1); wiederherstellbar über POST /api/restore.
export function GET(req: Request): Promise<Response> {
  return download(req, { name: 'packbinder-export-{day}.json', type: 'application/json; charset=utf-8', body: async ctx => JSON.stringify(await exportCollection(ctx), null, 2) });
}
