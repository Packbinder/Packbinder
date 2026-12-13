import { imageResponse, jsonResult, readUpload } from '@/app/_lib/upload';
import { PHOTO_LIMITS, photoFile, savePhoto } from '@/core/collection/photos';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Eigenes Foto eines Postens (Spec Bilder B4): nur an den Eigentümer.
export async function GET(req: Request, { params }: { params: Promise<{ entryId: string }> }): Promise<Response> {
  const { entryId } = await params;
  return imageResponse(req, async ctx => {
    const photo = await photoFile(ctx, entryId);
    return photo && { bytes: photo.bytes, type: 'image/webp', etag: photo.etag };
  });
}

// Hochladen: der Browser hat verkleinert und als WebP neu geschrieben; der Server prüft trotzdem Typ, Größe und Metadaten.
export async function POST(req: Request, { params }: { params: Promise<{ entryId: string }> }): Promise<Response> {
  const { entryId } = await params;
  return jsonResult(async () => {
    const { ctx, body } = await readUpload(req, { type: 'image/webp', maxBytes: PHOTO_LIMITS.bytes, invalidCode: 'INVALID_PHOTO' });
    return savePhoto(ctx, entryId, body);
  });
}
