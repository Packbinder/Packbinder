import { download } from '@/app/_lib/upload';
import { ownThemeFile } from '@/core/themes/themes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Eigene Theme-Datei herunterladen (Plan M5d): nur mit Sitzung, nur Themes dieses Kontos, als geprüftes JSON.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  return download(req, { name: 'packbinder-theme-{day}.json', type: 'application/json; charset=utf-8', body: async ctx => ownThemeFile(ctx, id).body });
}
