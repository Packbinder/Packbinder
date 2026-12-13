import { download } from '@/app/_lib/upload';
import { CSV_TEMPLATE } from '@/core/exchange/csv-import';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Beispieldatei für den CSV-Import (Spec CSV §1): feste Kopfzeile und zwei erfundene Zeilen.
export function GET(req: Request): Promise<Response> {
  return download(req, { name: 'packbinder-import-example.csv', type: 'text/csv; charset=utf-8', body: async () => CSV_TEMPLATE });
}
