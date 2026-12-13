import { imageResponse } from '@/app/_lib/upload';
import { catalogImage, IMAGE_SIZES } from '@/core/images/catalog';
import { IMAGE_MEDIA } from '@/core/images/download';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Katalogbild (Spec Bilder B2): Kopie auf Abruf, nur mit Sitzung, nur Objekte mit Bildquelle in eingeschalteten Spielen.
export async function GET(req: Request, { params }: { params: Promise<{ itemId: string; size: string }> }): Promise<Response> {
  const { itemId, size } = await params;
  const lang = new URL(req.url).searchParams.get('lang') ?? undefined;
  return imageResponse(req, async ctx => {
    if (!(IMAGE_SIZES as readonly string[]).includes(size) || (lang !== undefined && !/^[A-Za-z]{2,3}(-[A-Za-z]{2,4})?$/.test(lang))) return null;
    const image = await catalogImage(itemId, size as (typeof IMAGE_SIZES)[number], { language: lang, allowMirror: ctx.role === 'admin' });
    return image.status === 'ok' ? { bytes: image.bytes, type: IMAGE_MEDIA[image.type], etag: image.etag, source: image.source } : null;
  });
}
