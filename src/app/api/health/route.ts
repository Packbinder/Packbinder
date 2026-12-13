import { sql } from 'drizzle-orm';
import { priceHealth } from '../../../core/pricing/store/health';
import { requireAdmin } from '../../../core/auth/context';
import { getRuntime } from '../../../core/runtime';
import { imageSpaceLow } from '../../../core/images/catalog';
import { imagesEnabled } from '../../../core/images/settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// `status` hängt nur an der Hauptdatei; Preisdateien melden sich je Spiel in `prices` und `pricesDegraded` (Spec Preise §4.6).
function prices(db: Parameters<typeof priceHealth>[0]): { prices: ReturnType<typeof priceHealth>['prices']; pricesDegraded: boolean } {
  try { const health = priceHealth(db); return { prices: health.prices, pricesDegraded: health.degraded }; }
  catch { return { prices: {}, pricesDegraded: true }; }
}

// Bilder (Spec Bilder B2): bei zu wenig Freiplatz stehen Downloads still; der Grund steht hier und in der Verwaltung.
async function images(db: Parameters<typeof imagesEnabled>[0], config: { dataDir: string; imageMinFreeMb: number }): Promise<'off' | 'ok' | 'low-space'> {
  if (!imagesEnabled(db)) return 'off';
  try { return await imageSpaceLow(config.dataDir, config.imageMinFreeMb) ? 'low-space' : 'ok'; } catch { return 'low-space'; }
}

// Ohne Admin-Sitzung nur `status` und `db` (TCG-1): Version und Zustand der Instanz gehen Fremde nichts an. Healthcheck und Deploy lesen nur diese beiden.
// Eine fehlgeschlagene Sitzungsprüfung ändert die Antwort auf die knappe, nie auf einen Fehler. Jede Antwort `no-store` (Security-Check TCG-5).
const NO_STORE = { 'cache-control': 'no-store' };
export async function GET(req: Request): Promise<Response> {
  try {
    const { db, config } = getRuntime();
    db.get(sql`SELECT 1`);
    const admin = await requireAdmin(req.headers).then(() => true, () => false);
    return Response.json(admin ? { status: 'ok', version: config.version, db: 'ok', ...prices(db), images: await images(db, config) } : { status: 'ok', db: 'ok' }, { headers: NO_STORE });
  } catch {
    return Response.json({ status: 'error', db: 'error' }, { status: 503, headers: NO_STORE });
  }
}
