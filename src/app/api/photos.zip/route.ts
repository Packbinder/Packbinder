import { download } from '@/app/_lib/upload';
import { photoArchive } from '@/core/exchange/photos';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Fotos (ZIP) als zweiter Download neben dem JSON-Export (Spec Bilder B4): nur eigene Fotos, als Strom.
export function GET(req: Request): Promise<Response> {
  return download(req, { name: 'packbinder-photos-{day}.zip', type: 'application/zip', body: async ctx => photoArchive(ctx) });
}
