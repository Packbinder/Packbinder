import { imageResponse } from '@/app/_lib/upload';
import { releasePhotoFile } from '@/core/collection/confirm';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Foto eines Freigabe-Antrags (Spec Bilder B1d (1)): nur für das Konto selbst und Prüfende in ihren Spielen.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  return imageResponse(req, async ctx => { const photo = await releasePhotoFile(ctx, id); return photo && { bytes: photo.bytes, type: 'image/webp', etag: photo.etag }; });
}
