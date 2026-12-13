import { desc, gte } from 'drizzle-orm';
import { assertAdmin } from '../auth/admin';
import type { UserContext } from '../auth/types';
import { catalogGame } from '../db/schema/catalog';
import { jobRun } from '../db/schema/jobs';
import { priceFetch } from '../db/schema/pricing';
import { getRuntime } from '../runtime';

// Job-Protokoll für den Admin (Plan M5 C2): Läufe und Preisabrufe der letzten 30 Tage, neueste zuerst.
// Nur Status und Fehlercode; rohe Meldungen und Ergebnisse (Pfade, Adressen) erscheinen nicht.
export type JobLogEntry =
  | { kind: 'job'; id: string; jobId: string; at: string; finishedAt: string | null; status: 'running' | 'ok' | 'error'; errorCode: string | null; errorDetail: 'gameUnavailable' | null; gameId: string | null }
  | { kind: 'prices'; id: string; source: string; gameId: string; day: string; at: string; status: 'ok' | 'error' | 'off' };
const DAYS = 30;
function errorCode(message: string | null): string | null {
  try {
    const code: unknown = message ? (JSON.parse(message) as { code?: unknown }).code : null;
    return typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(code) ? code : null;
  } catch { return null; }
}
export async function adminJobLog(admin: UserContext, opts: { limit: number }): Promise<JobLogEntry[]> {
  const db = admin.db ?? getRuntime().db;
  assertAdmin(db, admin);
  const limit = Number.isSafeInteger(opts.limit) ? Math.min(Math.max(opts.limit, 1), 500) : 100;
  const since = new Date(Date.now() - DAYS * 86400000).toISOString();
  const gameIds = new Set(db.select({ id: catalogGame.id }).from(catalogGame).all().map(g => g.id));
  function details(message: string | null) {
    try {
      const data = JSON.parse(message ?? '{}') as { code?: unknown; message?: unknown; gameId?: unknown };
      return { gameId: typeof data.gameId === 'string' && gameIds.has(data.gameId) ? data.gameId : null,
        errorDetail: data.code === 'NOT_FOUND' && data.message === 'Spiel nicht eingeschaltet oder unbekannt' ? 'gameUnavailable' as const : null };
    } catch { return { gameId: null, errorDetail: null }; }
  }
  const jobs = db.select().from(jobRun).where(gte(jobRun.startedAt, since)).orderBy(desc(jobRun.startedAt), desc(jobRun.id)).limit(limit).all()
    .map((row): JobLogEntry => ({ kind: 'job', id: `job-${row.id}`, jobId: row.jobId, at: row.startedAt, finishedAt: row.finishedAt, status: row.status,
      ...details(row.status === 'error' ? row.message : null), errorCode: row.status === 'error' ? errorCode(row.message) : null }));
  const fetches = db.select().from(priceFetch).where(gte(priceFetch.attemptedAt, since)).orderBy(desc(priceFetch.attemptedAt)).limit(limit).all()
    .map((row): JobLogEntry => ({ kind: 'prices', id: `prices-${row.source}-${row.gameId}-${row.day}`, source: row.source, gameId: row.gameId, day: row.day,
      at: row.attemptedAt, status: row.status }));
  return [...jobs, ...fetches].sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
}
