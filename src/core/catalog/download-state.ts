import { eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { instanceMeta } from '../db/schema/meta';
import { runInTransaction } from '../db/tx';

/** Ergebnis des letzten Paket-Downloads (Plan M6 R1.5); die Verwaltung zeigt daraus den letzten Fehler. */
export type DownloadState = { at: string; status: 'downloaded' | 'current' | 'error'; version?: string | null; error?: { code: string; message: string } };
const KEY = 'catalogDownload';
export function saveDownload(db: Db, result: { status?: 'downloaded' | 'current'; version?: string | null; error?: { code: string; message: string } }, at = new Date()): void {
  const state: DownloadState = result.error ? { at: at.toISOString(), status: 'error', error: result.error } : { at: at.toISOString(), status: result.status ?? 'current', version: result.version ?? null };
  runInTransaction(db, tx => { tx.insert(instanceMeta).values({ key: KEY, value: JSON.stringify(state) }).onConflictDoUpdate({ target: instanceMeta.key, set: { value: JSON.stringify(state) } }).run(); });
}
export function lastDownload(db: Db): DownloadState | null {
  const raw = db.select().from(instanceMeta).where(eq(instanceMeta.key, KEY)).get()?.value;
  try { return raw ? JSON.parse(raw) as DownloadState : null; } catch { return null; }
}
