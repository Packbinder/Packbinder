import { assertAdmin } from '../auth/admin';
import type { UserContext } from '../auth/types';
import { fail } from '../collection/rules';
import { priceFileBytes, pricesDirFor, readQuarantineHistory } from '../db/prices/file';
import { priceFiles } from '../db/prices/files';
import { gameModules } from '../modules/games';
import { getRuntime } from '../runtime';
import { runInTransaction } from '../db/tx';
import { migrationBlocked, type MigrationBlocked } from './store/markers';
import { outsideScopeBytes } from './store/prune';
import { PRICE_PROFILES, priceProfile, profileRank, setPriceProfileSync, type PriceProfile } from './visibility';
import { clearProfileNotice } from '../setup/state';

// Verwaltung → Instanz (Spec Preise §4.5/§4.6): Preisdateien je Spiel mit Größe, blockierter Umzug, letzte Quarantäne.
export type AdminPriceGame = { gameId: string; bytes: number; quarantine: { at: string; file: string } | null };
export type AdminPriceOverview = { games: AdminPriceGame[]; blocked: MigrationBlocked | null };

export async function adminPriceFiles(admin: UserContext): Promise<AdminPriceOverview> {
  const { db } = getRuntime(); assertAdmin(db, admin);
  const dir = pricesDirFor(db); const games: AdminPriceGame[] = [];
  for (const { manifest: { id } } of gameModules()) {
    const bytes = priceFileBytes(dir, id); if (bytes === null) continue;
    let quarantine: AdminPriceGame['quarantine'] = null;
    try {
      const last = (() => { const file = priceFiles(dir).read(id); return file ? readQuarantineHistory(file).at(-1) : undefined; })();
      if (last) quarantine = { at: last.at, file: last.file };
    } catch { /* Unlesbar: die Größe genügt, der Health-Zustand meldet „broken“. */ }
    games.push({ gameId: id, bytes, quarantine });
  }
  return { games, blocked: migrationBlocked(db) };
}

/** Preisdaten eines Spiels löschen, exklusiv im Worker und in der Warteschlange der Preis-Jobs. */
export async function deleteGamePrices(admin: UserContext, gameId: string): Promise<{ bytes: number }> {
  const { db, scheduler } = getRuntime(); assertAdmin(db, admin);
  if (!gameModules().some(g => g.manifest.id === gameId)) fail('NOT_FOUND');
  const run = await scheduler.runNow('price-delete', { gameId });
  if (run.status === 'skipped') fail('CONFLICT');
  if (run.status === 'error') fail('PRICES_DELETE_FAILED');
  return { bytes: (run.result as { bytes: number }).bytes };
}

/**
 * Rückfrage vor einem Profilwechsel (Spec Preise §2): abwärts die geschätzte Größe außerhalb des neuen Umfangs, die
 * `changePriceProfile(…, { prune: true })` freigäbe; aufwärts nichts zu löschen.
 */
export async function previewPriceProfile(admin: UserContext, to: PriceProfile): Promise<{ from: PriceProfile; to: PriceProfile; down: boolean; bytes: number }> {
  const { db } = getRuntime(); assertAdmin(db, admin);
  if (!(PRICE_PROFILES as readonly unknown[]).includes(to)) fail('BAD_REQUEST');
  const from = priceProfile(db); const down = profileRank(to) < profileRank(from);
  return { from, to, down, bytes: down ? outsideScopeBytes(db, pricesDirFor(db), to).reduce((sum, g) => sum + g.bytes, 0) : 0 };
}
/**
 * Profil wechseln. Aufwärts beginnt der nächste Abruf mit Anfangspunkten. Abwärts bleiben die Daten stehen, werden aber nicht
 * fortgeschrieben und nicht angezeigt; mit `prune` löscht der Worker alles außerhalb des neuen Umfangs (Job `price-prune`).
 */
export async function changePriceProfile(admin: UserContext, to: PriceProfile, opts: { prune: boolean }): Promise<{ profile: PriceProfile; bytes: number | null }> {
  const { db, scheduler } = getRuntime();
  // Ein Wechsel bestätigt das Profil: der Hinweis „Neu: Preisumfang wählen“ bestehender Instanzen (Spec §6) entfällt.
  runInTransaction(db, tx => { assertAdmin(tx, admin); setPriceProfileSync(tx, to); clearProfileNotice(tx); });
  if (!opts.prune) return { profile: to, bytes: null };
  const run = await scheduler.runNow('price-prune', { profile: to });
  if (run.status === 'skipped') fail('CONFLICT');
  if (run.status === 'error') fail('PRICES_DELETE_FAILED');
  return { profile: to, bytes: (run.result as { games: { bytes: number }[] }).games.reduce((sum, g) => sum + g.bytes, 0) };
}
