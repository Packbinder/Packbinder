import { download } from '@/app/_lib/upload';
import { exportCsv } from '@/core/exchange/csv';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Bestand als CSV (Plan M5, C1): eine Zeile je Posten, UTF-8 mit BOM, Semikolon (M4d).
export function GET(req: Request): Promise<Response> {
  return download(req, { name: 'packbinder-collection-{day}.csv', type: 'text/csv; charset=utf-8', body: exportCsv });
}
