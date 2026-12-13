import { eq } from 'drizzle-orm';
import { catalogGame } from '../db/schema/catalog';
import { snapshotAll } from '../pricing/snapshot';
import { syncPrices } from '../pricing/import';
import { parentPort, workerData } from 'node:worker_threads';
import { syncGame } from './sync';
import { openDatabase, closeDatabase } from '../db/client';
import { importCurrentPackage } from './package-import';
import { downloadPackage } from './package-download';
import { pricesDir } from '../db/prices/file';
import { localFileRelease, workerFileRelease } from '../pricing/store/files';
import { deletePriceData } from '../pricing/store/health';
import { migrateLegacyPrices } from '../pricing/store/migrate';
import { pruneOutsideScope } from '../pricing/store/prune';
import { priceProfile, profileRank, type PriceProfile } from '../pricing/visibility';
const opts = workerData as { task?: 'sync' | 'package' | 'download' | 'prices' | 'snapshot' | 'prices-delete' | 'prices-prune' | 'e2e-prices'; deadlineMs?: number; profile?: PriceProfile; timezone?: string; priceMaxAgeDays?: number; dataDir: string; gameId: string; version: string; games: string[]; dir: string; keysDir: string; today: string; catalogUrl: string | null; keep: string[]; floor: string | null };
try {
  const signal = new AbortController().signal;
  // Gesamtfrist des Preis-Laufs (#94): abgelaufen schon beim Start oder per Zeitgeber; `syncPrices` und `snapshotAll` brechen am nächsten Prüfpunkt ab.
  const deadline = (ms: number | undefined): AbortSignal => ms === undefined ? signal
    : ms > Date.now() ? AbortSignal.timeout(ms - Date.now()) : AbortSignal.abort(new DOMException('Gesamtfrist überschritten', 'TimeoutError'));
  // Nur E2E: synthetische Preise in die Preisdateien (Plan Preise T1.4); ohne E2E_SEED=1 abgelehnt.
  const e2ePrices = async () => {
    if (process.env.E2E_SEED !== '1') throw Object.assign(new Error('E2E-Preise nur mit E2E_SEED=1'), { code: 'FORBIDDEN' });
    const { seedE2EPrices } = await import('../pricing/e2e-prices');
    const db = await openDatabase(opts.dataDir); try { return seedE2EPrices(db, { games: opts.games, today: opts.today }); } finally { await closeDatabase(db); }
  };
  // Preisdaten eines Spiels löschen (Verwaltung): exklusiv, die App schließt vorher ihre Verbindungen (Spec Preise §4.6).
  const deletePrices = () => { const dir = pricesDir(opts.dataDir); return deletePriceData(dir, opts.gameId, workerFileRelease(parentPort!, { local: localFileRelease(dir) })); };
  // Profilwechsel abwärts mit Bestätigung (Spec Preise §2): löscht außerhalb des Umfangs; nie mehr, als das aktuelle Profil braucht.
  const prunePrices = async () => {
    const db = await openDatabase(opts.dataDir); const dir = pricesDir(opts.dataDir);
    try {
      const current = priceProfile(db); const profile = profileRank(current) > profileRank(opts.profile!) ? current : opts.profile!;
      return { profile, ...await pruneOutsideScope(db, dir, profile, workerFileRelease(parentPort!, { local: localFileRelease(dir) })) };
    } finally { await closeDatabase(db); }
  };
  // Paket-Download (Plan M6 R1.2): der Job ruft ihn nur mit CATALOG_URL auf; schreibt ausschließlich unter DATA_DIR/catalog/.
  const download = () => downloadPackage({ url: opts.catalogUrl!, dataDir: opts.dataDir, imageDir: opts.dir, keysDir: opts.keysDir, appVersion: opts.version, signal, keep: opts.keep ?? [], floor: opts.floor ?? null });
  const result = opts.task === 'download' ? await download() : opts.task === 'prices-delete' ? await deletePrices() : opts.task === 'prices-prune' ? await prunePrices() : opts.task === 'e2e-prices' ? await e2ePrices() : opts.task === 'snapshot' ? await (async () => { const db = await openDatabase(opts.dataDir); try { return await snapshotAll(new Date(), { db, timezone: opts.timezone, maxAgeDays: opts.priceMaxAgeDays, signal }); } finally { await closeDatabase(db); } })() : opts.task === 'prices' ? await (async () => {
    const limited = deadline(opts.deadlineMs); limited.throwIfAborted();
    const db = await openDatabase(opts.dataDir);
    try {
      // Preisdateien: die App schließt ihre Verbindungen auf Anfrage über den Elternthread (Quarantäne, Spec Preise §4.6).
      const files = workerFileRelease(parentPort!, { local: localFileRelease(pricesDir(opts.dataDir)) });
      // Umzug aus price_point für alle Spiele mit alten Punkten, vor dem ersten Abruf (Spec Preise §4.5).
      const migration = await migrateLegacyPrices(db, { files });
      const games = db.select().from(catalogGame).where(eq(catalogGame.enabled, true)).all().filter(g => !opts.gameId || g.id === opts.gameId);
      const results = [];
      for (const game of games) results.push(await syncPrices({ db, gameId: game.id, signal: limited, timezone: opts.timezone, version: opts.version, files }));
      return { migration, games: results, snapshot: await snapshotAll(new Date(), { db, timezone: opts.timezone, maxAgeDays: opts.priceMaxAgeDays, signal: limited }) };
    } finally { await closeDatabase(db); }
  })() : opts.task === 'package' ? await (async () => { const db = await openDatabase(opts.dataDir); try { return await importCurrentPackage(db, { imageDir: opts.dir, dataDir: opts.dataDir, keysDir: opts.keysDir, games: opts.games, signal }); } finally { await closeDatabase(db); } })() : await syncGame({ ...opts, signal });
  parentPort!.postMessage({ result });
} catch (error) {
  const e = error as { code?: unknown; name?: unknown; message?: string };
  // Ein `DOMException` trägt eine Zahl als `code`; die abgelaufene Gesamtfrist meldet sich als `TimeoutError` (#94).
  const code = typeof e.code === 'string' ? (e.code.startsWith('SQLITE_BUSY') ? 'DB_BUSY' : e.code) : e.name === 'TimeoutError' ? 'DEADLINE' : 'INTERNAL';
  parentPort!.postMessage({ error: { code, message: e.message ?? String(error) } });
} finally { parentPort!.close(); }
