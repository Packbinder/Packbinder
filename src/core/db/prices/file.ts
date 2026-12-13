import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import Database from 'better-sqlite3';
import type { Db } from '../client';
import { repairEmptyImports } from './import';

// Preisdatei je Spiel (Spec Preise §4): eigene SQLite-Datei mit WAL, eigener Schemaversion in `meta`.
// Direktes SQL auf Preisdateien steht ausschließlich unter src/core/db/prices/.
export type PriceDb = Database.Database;
// 2: Reihen in price_series, Tage als Zahl, price_admitted nur als Abweichung (Entscheid Orchestrator 24.10.2026).
// 3: price_suspect ohne Episoden, je gehaltenem Tag Rohwert, gezählter Durchschnitt und Referenz (Entscheid Oliver 25.10.2026).
// 4: Archiv-Import (Spec Umzug §3): `import_run.archive` kennzeichnet Archivtage, `price_archive` hält je Quelle die dauerhafte
// dauerhafte obere Archivgrenze (Tageszahl) und den Stand des Imports.
export const PRICES_SCHEMA_VERSION = 4;
export class PriceFileBrokenError extends Error {
  readonly code = 'PRICES_BROKEN';
  constructor(readonly gameId: string, reason: string, options?: { cause?: unknown }) { super(`Preisdatei ${gameId} beschädigt: ${reason}`, options); }
}
export type QuarantineEntry = { at: string; file: string };

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS price_series (id INTEGER PRIMARY KEY, source TEXT NOT NULL, external_id TEXT NOT NULL, field TEXT NOT NULL, currency TEXT NOT NULL,
  UNIQUE (source, external_id, field, currency));
CREATE TABLE IF NOT EXISTS price_value (series_id INTEGER NOT NULL, day INTEGER NOT NULL, value_minor INTEGER, PRIMARY KEY (series_id, day)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS price_current (series_id INTEGER PRIMARY KEY, value_minor INTEGER, valid_from INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS price_coverage (series_id INTEGER NOT NULL, from_day INTEGER NOT NULL, to_day INTEGER, PRIMARY KEY (series_id, from_day)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS price_admitted (series_id INTEGER NOT NULL, day INTEGER NOT NULL, value_minor INTEGER, reason TEXT NOT NULL, PRIMARY KEY (series_id, day)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS price_suspect (series_id INTEGER NOT NULL, day INTEGER NOT NULL, value_minor INTEGER NOT NULL, counted_minor INTEGER,
  reference TEXT NOT NULL CHECK (reference IN ('avg7', 'avg30', 'v2')), PRIMARY KEY (series_id, day)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS import_run (source TEXT NOT NULL, day TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('ok', 'error', 'off')),
  published_at TEXT NOT NULL, data_created_at TEXT, error_code TEXT, archive INTEGER NOT NULL DEFAULT 0 CHECK (archive IN (0, 1)), PRIMARY KEY (source, day)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS price_archive (source TEXT PRIMARY KEY, last_day INTEGER NOT NULL, set_at TEXT NOT NULL, file_sha256 TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'done')), cursor TEXT, result TEXT) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS import_stage (source TEXT NOT NULL, external_id TEXT NOT NULL, field TEXT NOT NULL, currency TEXT NOT NULL,
  value_minor INTEGER, history INTEGER NOT NULL DEFAULT 1, series_id INTEGER, PRIMARY KEY (source, external_id, field, currency)) WITHOUT ROWID;`;

export function pricesDir(dataDir: string): string { return join(dataDir, 'prices'); }
export function pricesDirFor(db: Db): string { return pricesDir(dirname(db.$client.name)); }
export function priceFilePath(dir: string, gameId: string): string {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(gameId)) throw Error(`Ungültige Spiel-ID für eine Preisdatei: ${JSON.stringify(gameId)}`);
  return join(dir, `${gameId}.sqlite`);
}
// Beschädigt heißt nur: integrity_check schlägt fehl oder Schema/Version sind nicht lesbar (Spec §4.6).
// Belegt (SQLITE_BUSY), fehlende Rechte, voller Datenträger und E/A-Fehler sind keine Beschädigung.
export function isBrokenPriceFile(error: unknown): boolean {
  if (error instanceof PriceFileBrokenError) return true;
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && (code.startsWith('SQLITE_CORRUPT') || code.startsWith('SQLITE_NOTADB'));
}
/** Für Leser: beschädigt (wie oben) oder ein fachliches Schema, das nicht passt (fehlende Tabelle oder Spalte). */
export function isUnreadablePriceFile(error: unknown): boolean {
  if (isBrokenPriceFile(error)) return true;
  const e = error as { code?: unknown; message?: unknown } | null;
  return e?.code === 'SQLITE_ERROR' && /no such (table|column)/i.test(String(e.message));
}
// Pflichtschema: jede Tabelle mit diesen Spalten. CREATE TABLE IF NOT EXISTS prüft vorhandene Tabellen nicht.
const REQUIRED: Record<string, string[]> = {
  meta: ['key', 'value'], price_series: ['id', 'source', 'external_id', 'field', 'currency'], price_value: ['series_id', 'day', 'value_minor'],
  price_current: ['series_id', 'value_minor', 'valid_from'], price_coverage: ['series_id', 'from_day', 'to_day'],
  price_admitted: ['series_id', 'day', 'value_minor', 'reason'], price_suspect: ['series_id', 'day', 'value_minor', 'counted_minor', 'reference'],
  import_run: ['source', 'day', 'status', 'published_at', 'data_created_at', 'error_code'],
  import_stage: ['source', 'external_id', 'field', 'currency', 'value_minor', 'history', 'series_id'],
};
// Erst ab Version 4; Leser brauchen beides nicht und lesen Version 3 weiter.
const REQUIRED_V4: Record<string, string[]> = {
  import_run: [...REQUIRED.import_run, 'archive'], price_archive: ['source', 'last_day', 'set_at', 'file_sha256', 'status', 'cursor', 'result'],
};
function checkSchema(db: PriceDb, gameId: string, version: number): void {
  for (const [table, columns] of Object.entries({ ...REQUIRED, ...(version >= 4 && REQUIRED_V4) })) {
    const present = new Set((db.pragma(`table_info(${table})`) as { name: string }[]).map(c => c.name));
    const missing = columns.filter(c => !present.has(c));
    if (missing.length) throw new PriceFileBrokenError(gameId, `Schema: ${table} ohne ${missing.join(', ')}`);
  }
}
function schemaVersion(db: PriceDb, gameId: string, opts: { upgradable?: boolean; readable?: boolean } = {}): number {
  const table = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'meta'").get();
  const value = table ? db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").pluck().get() : undefined;
  const version = Number(value);
  if (!Number.isSafeInteger(version) || version < 1) throw new PriceFileBrokenError(gameId, 'Schemaversion nicht lesbar');
  // Eine ältere Version (1 gab es nur vor dem ersten Einsatz) wird nicht umgebaut: Quarantäne und Neubau wie bei Beschädigung.
  // Version 2 (Teil 1, ohne Ausreißerzeilen) baut der Worker an Ort und Stelle um (upgradeV2), Version 3 ebenso (upgradeV3);
  // Version 3 lesen Leser bis dahin weiter.
  if (version < PRICES_SCHEMA_VERSION && !(opts.upgradable && (version === 2 || version === 3)) && !(opts.readable && version === 3)) throw new PriceFileBrokenError(gameId, `Schemaversion ${version} wird nicht umgebaut`);
  if (version > PRICES_SCHEMA_VERSION) throw Object.assign(new Error(`Preisdatei ${gameId} hat eine neuere Schemaversion (${version})`), { code: 'PRICES_SCHEMA_NEWER' });
  const game = db.prepare("SELECT value FROM meta WHERE key = 'game'").pluck().get();
  if (game !== gameId) throw new PriceFileBrokenError(gameId, 'gehört zu einem anderen Spiel');
  return version;
}

/**
 * v2 → v3 (Entscheid Oliver 25.10.2026, Nachbesserung PR #48): gespeicherte Bewertungen bleiben. `price_admitted` bleibt unverändert
 * (die Summen der alten Tage); jede `held`-Zeile der Episoden-Logik wird eine Marke mit dem damals gezählten Wert und der Referenz
 * `v2`, Endzeilen (`confirmed`, `expired`) entfallen. Die Referenzen liegen nur für den jüngsten Import vor (`price_current`); diesen
 * Tag rechnet der Worker danach zustandslos neu (`recompute_outliers` in `meta`, `recomputeAfterUpgrade`).
 */
function upgradeV2(db: PriceDb): void {
  const held = db.prepare("SELECT series_id, day, value_minor FROM price_suspect_v2 WHERE state = 'held' AND value_minor IS NOT NULL").all() as { series_id: number; day: number; value_minor: number }[];
  const rawDay = db.prepare('SELECT max(day) FROM price_value WHERE series_id = ? AND day <= ?').pluck();
  const raw = db.prepare('SELECT value_minor FROM price_value WHERE series_id = ? AND day = ?').pluck();
  const deviation = db.prepare('SELECT value_minor FROM price_admitted WHERE series_id = ? AND day >= ? AND day <= ? ORDER BY day DESC LIMIT 1');
  const insert = db.prepare("INSERT INTO price_suspect (series_id, day, value_minor, counted_minor, reference) VALUES (?, ?, ?, ?, 'v2')");
  for (const row of held) {
    const from = rawDay.get(row.series_id, row.day) as number | null;
    const dev = from === null ? undefined : deviation.get(row.series_id, from, row.day) as { value_minor: number | null } | undefined;
    insert.run(row.series_id, row.day, row.value_minor, dev ? dev.value_minor : from === null ? null : raw.get(row.series_id, from) as number | null);
  }
  db.exec('DROP TABLE price_suspect_v2');
  db.prepare("INSERT INTO meta (key, value) VALUES ('recompute_outliers', '1') ON CONFLICT (key) DO UPDATE SET value = excluded.value").run();
}
/** v3 → v4 (Umzug Teil 2): alle vorhandenen Abrufe sind eigene (`archive = 0`); `price_archive` legt das Schema an. */
function upgradeV3(db: PriceDb): void {
  if ((db.pragma('table_info(import_run)') as { name: string }[]).some(c => c.name === 'archive')) return;
  db.exec('ALTER TABLE import_run ADD COLUMN archive INTEGER NOT NULL DEFAULT 0 CHECK (archive IN (0, 1))');
}

/** Schreibende Verbindung des Workers; legt Datei und Schema an, prüft eine vorhandene Datei vollständig (integrity_check). */
export function openPriceFileWrite(dir: string, gameId: string, opts: { busyTimeoutMs?: number; quarantined?: QuarantineEntry } = {}): PriceDb {
  const path = priceFilePath(dir, gameId); mkdirSync(dir, { recursive: true });
  const existed = existsSync(path) && statSync(path).size > 0;
  let db: PriceDb | undefined;
  try {
    db = new Database(path);
    db.pragma(`busy_timeout = ${opts.busyTimeoutMs ?? 5000}`);
    db.pragma('journal_mode = WAL');
    let version: number | null = null;
    if (existed) {
      version = schemaVersion(db, gameId, { upgradable: true });
      const check = db.pragma('integrity_check') as { integrity_check: string }[];
      if (check.length !== 1 || check[0].integrity_check !== 'ok') throw new PriceFileBrokenError(gameId, `integrity_check: ${check.slice(0, 3).map(c => c.integrity_check).join('; ')}`);
    }
    const conn = db;
    conn.transaction(() => {
      if (version === 2) conn.exec('ALTER TABLE price_suspect RENAME TO price_suspect_v2');
      if (version === 2 || version === 3) upgradeV3(conn);
      conn.exec(SCHEMA);
      if (version === 2) upgradeV2(conn);
      if (version !== null && version < PRICES_SCHEMA_VERSION) conn.prepare("UPDATE meta SET value = ? WHERE key = 'schema_version'").run(String(PRICES_SCHEMA_VERSION));
      const meta = conn.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING');
      meta.run('schema_version', String(PRICES_SCHEMA_VERSION)); meta.run('game', gameId);
      const entry = opts.quarantined && { at: opts.quarantined.at, file: relative(dir, opts.quarantined.file) };
      if (entry && !readQuarantineHistory(conn).some(h => h.at === entry.at && h.file === entry.file)) {
        const history = [...readQuarantineHistory(conn), entry];
        conn.prepare("INSERT INTO meta (key, value) VALUES ('quarantine_history', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(JSON.stringify(history));
      }
    }).immediate();
    checkSchema(db, gameId, schemaVersion(db, gameId));
    repairEmptyImports(db);
    return db;
  } catch (error) {
    db?.close();
    if (isBrokenPriceFile(error) && !(error instanceof PriceFileBrokenError)) throw new PriceFileBrokenError(gameId, (error as Error).message, { cause: error });
    throw error;
  }
}

/** Nur lesende Verbindung der App; null, wenn die Datei fehlt oder nicht lesbar ist (kein Preis, kein Abbruch der Hauptabfrage). */
export function openPriceFileRead(dir: string, gameId: string): PriceDb | null {
  const path = priceFilePath(dir, gameId);
  if (!existsSync(path)) return null;
  let db: PriceDb | undefined;
  try {
    db = new Database(path, { readonly: true, fileMustExist: true });
    db.pragma('busy_timeout = 5000');
    checkSchema(db, gameId, schemaVersion(db, gameId, { readable: true }));
    return db;
  } catch { db?.close(); return null; }
}

export function readQuarantineHistory(db: PriceDb): QuarantineEntry[] {
  const value = db.prepare("SELECT value FROM meta WHERE key = 'quarantine_history'").pluck().get();
  if (typeof value !== 'string') return [];
  try { const parsed: unknown = JSON.parse(value); return Array.isArray(parsed) ? parsed as QuarantineEntry[] : []; } catch { return []; }
}

const pendingPath = (dir: string, gameId: string) => { priceFilePath(dir, gameId); return join(dir, 'quarantine', `${gameId}.pending.json`); };
/** Begonnene, noch nicht in eine neue Datei übernommene Quarantäne (Abbruch nach dem Verschieben). */
export function pendingQuarantine(dir: string, gameId: string): QuarantineEntry | null {
  try { const v = JSON.parse(readFileSync(pendingPath(dir, gameId), 'utf8')) as QuarantineEntry; return typeof v?.at === 'string' && typeof v.file === 'string' ? v : null; }
  catch { return null; }
}
export function clearPendingQuarantine(dir: string, gameId: string): void { rmSync(pendingPath(dir, gameId), { force: true }); }
/** Verschiebt `<spiel>.sqlite` samt `-wal`/`-shm` nach `quarantine/<spiel>-<ISO-Zeit>.sqlite*`; die App hat ihre Verbindungen vorher geschlossen. */
export function quarantinePriceFile(dir: string, gameId: string, now: Date): string {
  const path = priceFilePath(dir, gameId); const target = join(dir, 'quarantine', `${gameId}-${now.toISOString().replace(/[:.]/g, '-')}.sqlite`);
  mkdirSync(dirname(target), { recursive: true });
  // Vor dem Verschieben dauerhaft vermerken: ein Abbruch danach bleibt sichtbar und wird beim nächsten Öffnen abgeschlossen.
  writeFileSync(pendingPath(dir, gameId), JSON.stringify({ at: now.toISOString(), file: target }));
  for (const suffix of ['', '-wal', '-shm']) if (existsSync(path + suffix)) renameSync(path + suffix, target + suffix);
  return target;
}

const FILE_SUFFIXES = ['', '-wal', '-shm'];
/** Größe von `<spiel>.sqlite` samt `-wal`/`-shm` in Byte; null ohne Datei. */
export function priceFileBytes(dir: string, gameId: string): number | null {
  const path = priceFilePath(dir, gameId); if (!existsSync(path)) return null;
  return FILE_SUFFIXES.reduce((sum, suffix) => sum + (existsSync(path + suffix) ? statSync(path + suffix).size : 0), 0);
}
/** Löscht `<spiel>.sqlite` samt `-wal`/`-shm`; die App hat ihre Verbindungen vorher geschlossen. Gibt die freigegebenen Byte zurück. */
export function removePriceFile(dir: string, gameId: string): number {
  const bytes = priceFileBytes(dir, gameId) ?? 0; const path = priceFilePath(dir, gameId);
  for (const suffix of FILE_SUFFIXES) rmSync(path + suffix, { force: true });
  return bytes;
}
