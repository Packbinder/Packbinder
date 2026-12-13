import Database from 'better-sqlite3';
import { dayNumber, dayString } from './day';
import { priceFilePath, type PriceDb } from './file';
import { firstOkKey } from './import';

// SQL des Archiv-Imports (Spec Umzug §3, Plan A1). Eigener Schreibweg neben `commitStage`: schreibt nur Archivtage bis zur
// Archivgrenze (`price_archive.last_day`) und berührt nie `price_current`, eigene Zeiträume, eigene `import_run`-Zeilen oder
// Ausreißerbewertungen. Die Tagespunkte des Archivs liegen vorher in einer eigenen temporären Datei (Staging), nie im Heap.
export type ArchiveState = { lastDay: string; fileSha256: string; status: 'running' | 'done'; cursor: [string, string] | null; result: string | null; afterDay: string | null };
const afterKey = (source: string) => `source:${source}:archive_after`;
const hasSeries = (db: PriceDb, source: string) => Boolean(db.prepare('SELECT 1 FROM price_series WHERE source = ? LIMIT 1').get(source));
const hasTable = (db: PriceDb, name: string) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
const hasArchiveFlag = (db: PriceDb) => (db.pragma('table_info(import_run)') as { name: string }[]).some(c => c.name === 'archive');

/** Archivgrenze und Stand je Quelle; `null` ohne Archiv (auch bei einer nur lesend geöffneten Datei der Version 3). */
export function archiveState(db: PriceDb, source: string): ArchiveState | null {
  if (!hasTable(db, 'price_archive')) return null;
  const row = db.prepare('SELECT last_day, file_sha256, status, cursor, result FROM price_archive WHERE source = ?').get(source) as
    { last_day: number; file_sha256: string; status: 'running' | 'done'; cursor: string | null; result: string | null } | undefined;
  return row ? { lastDay: dayString(row.last_day), fileSha256: row.file_sha256, status: row.status, cursor: row.cursor ? JSON.parse(row.cursor) as [string, string] : null, result: row.result, afterDay: (db.prepare('SELECT value FROM meta WHERE key = ?').pluck().get(afterKey(source)) as string | undefined) || null } : null;
}
/** Last actually imported archive day, rather than the permanent upper boundary. */
export function lastArchiveDay(db: PriceDb, source: string): string | null {
  return hasArchiveFlag(db) ? db.prepare('SELECT max(day) FROM import_run WHERE source = ? AND archive = 1').pluck().get(source) as string | null : null;
}
/** Tage mit eigenem Abruf der Quelle (jeder Status, kein Archivtag) bis einschließlich `upTo`, aufsteigend. */
export function ownRunDays(db: PriceDb, source: string, upTo: string): string[] {
  return db.prepare(`SELECT day FROM import_run WHERE source = ? AND day <= ?${hasArchiveFlag(db) ? ' AND archive = 0' : ''}${hasSeries(db, source) ? '' : " AND status <> 'ok' AND coalesce(error_code, '') <> 'PRICE_SCOPE_EMPTY'"} ORDER BY day`).pluck().all(source, upTo) as string[];
}
/**
 * Erster Tag eigener Preisdaten der Quelle, `null` ohne welche (nur vor dem ersten Archiv-Import aufrufen, dann ist alles in der Datei
 * eigen): der gemerkte erste Erfolg (`firstOkKey`), der früheste eigene `ok`-Abruf und, falls ein Abruf später überschrieben wurde oder
 * die Datei älter ist, der früheste eigene Zeitraum bzw. Wert der Quelle. So kann kein Archivzeitraum einen eigenen überlappen.
 */
export function firstOwnDay(db: PriceDb, source: string): string | null {
  if (!hasSeries(db, source)) return null;
  const days = [
    db.prepare('SELECT value FROM meta WHERE key = ?').pluck().get(firstOkKey(source)) as string | undefined,
    db.prepare(`SELECT min(day) FROM import_run WHERE source = ? AND status = 'ok'${hasArchiveFlag(db) ? ' AND archive = 0' : ''}`).pluck().get(source) as string | null,
    ...(['SELECT min(from_day) FROM price_coverage', 'SELECT min(day) FROM price_value'].map(sql =>
      db.prepare(`${sql} WHERE series_id IN (SELECT id FROM price_series WHERE source = ?)`).pluck().get(source) as number | null)
      .map(day => day === null ? null : dayString(day))),
  ].filter((day): day is string => typeof day === 'string');
  return days.length ? days.reduce((a, b) => a < b ? a : b) : null;
}

/** Snapshot for a follow-up file, persisted atomically with its SHA before the first series write. */
export type ArchiveSnapshot = { newSeries: string[]; runDays: string[] };
const snapshotKey = (source: string) => `source:${source}:archive_snapshot`;
export function archiveSnapshot(db: PriceDb, source: string): ArchiveSnapshot | null {
  const value = db.prepare('SELECT value FROM meta WHERE key = ?').pluck().get(snapshotKey(source)) as string | undefined;
  return value ? JSON.parse(value) as ArchiveSnapshot : null;
}
export function archiveRunDays(db: PriceDb, source: string): string[] {
  return db.prepare('SELECT day FROM import_run WHERE source = ? ORDER BY day').pluck().all(source) as string[];
}
export function archiveHasSeries(db: PriceDb, source: string, currency: string, externalId: string, field: string, boundary: string): boolean {
  return Boolean(db.prepare(`SELECT 1 FROM price_series s WHERE source = ? AND currency = ? AND external_id = ? AND field = ? AND
    (EXISTS (SELECT 1 FROM price_value v WHERE v.series_id = s.id AND v.day <= ?) OR
     EXISTS (SELECT 1 FROM price_coverage c WHERE c.series_id = s.id AND c.from_day <= ?))`).get(source,currency,externalId,field,dayNumber(boundary),dayNumber(boundary)));
}

export type StagedPoint = { day: number; minor: number };
export type ArchiveStage = {
  /** Ein Tagespunkt der Art `group`; mehrere am selben Tag: der zuletzt geschriebene (`recordedUs`, bei Gleichstand die spätere Zeile). */
  add(externalId: string, field: string, group: string, day: number, minor: number, recordedUs: number, line: number): void;
  flush(): void;
  count(): number;
  /** Entfernt Punkte an diesen Tagen (eigene Abrufe) und gibt ihre Zahl zurück. */
  removeDays(days: number[]): number;
  /** Entfernt Punkte von `field`, die am selben Tag nur den Wert von `shadow` derselben ID wiederholen; gibt ihre Zahl zurück. */
  removeShadowed(field: string, shadow: string): number;
  days(): number[];
  /** Beobachtungstage je Art: Tage mit irgendeinem Punkt dieser Art. */
  groupDays(): Map<string, number[]>;
  seriesCount(): number;
  seriesAfter(cursor: [string, string] | null, limit: number): [string, string][];
  points(externalId: string, field: string): StagedPoint[];
  group(externalId: string, field: string): string;
  /** Hat eine Reihe Punkte verschiedener Arten? (Fehler der Zuordnung) */
  mixedGroups(): boolean;
  close(): void;
};
/** Staging in einer privaten temporären Datei (leerer Dateiname: SQLite löscht sie beim Schließen). */
export function openArchiveStage(batch = 5000): ArchiveStage {
  const db = new Database('');
  db.exec(`CREATE TABLE point (external_id TEXT NOT NULL, field TEXT NOT NULL, grp TEXT NOT NULL, day INTEGER NOT NULL, value_minor INTEGER NOT NULL,
    recorded_us INTEGER NOT NULL, line INTEGER NOT NULL, PRIMARY KEY (external_id, field, day)) WITHOUT ROWID`);
  const insert = db.prepare(`INSERT INTO point (external_id, field, grp, day, value_minor, recorded_us, line) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (external_id, field, day) DO UPDATE SET grp = excluded.grp, value_minor = excluded.value_minor, recorded_us = excluded.recorded_us, line = excluded.line
    WHERE (excluded.recorded_us, excluded.line) > (point.recorded_us, point.line)`);
  const after = db.prepare('SELECT external_id, field FROM point WHERE (external_id, field) > (?, ?) GROUP BY external_id, field ORDER BY external_id, field LIMIT ?').raw();
  const points = db.prepare('SELECT day, value_minor AS minor FROM point WHERE external_id = ? AND field = ? ORDER BY day');
  const group = db.prepare('SELECT min(grp) FROM point WHERE external_id = ? AND field = ?').pluck();
  let pending: unknown[][] = [];
  const flush = () => { const work = pending; pending = []; if (work.length) db.transaction(() => { for (const row of work) insert.run(...row); })(); };
  return {
    add(...row) { pending.push(row); if (pending.length >= batch) flush(); },
    flush,
    count: () => db.prepare('SELECT count(*) FROM point').pluck().get() as number,
    removeDays(days) {
      const remove = db.prepare('DELETE FROM point WHERE day = ?');
      return db.transaction(() => days.reduce((n, day) => n + remove.run(day).changes, 0))();
    },
    removeShadowed: (field, shadow) => db.prepare(`DELETE FROM point AS p WHERE p.field = ? AND EXISTS (SELECT 1 FROM point q
      WHERE q.external_id = p.external_id AND q.field = ? AND q.day = p.day AND q.value_minor = p.value_minor)`).run(field, shadow).changes,
    days: () => db.prepare('SELECT DISTINCT day FROM point ORDER BY day').pluck().all() as number[],
    groupDays() {
      const out = new Map<string, number[]>();
      for (const [grp, day] of db.prepare('SELECT DISTINCT grp, day FROM point ORDER BY grp, day').raw().all() as [string, number][]) {
        let days = out.get(grp); if (!days) out.set(grp, days = []); days.push(day);
      }
      return out;
    },
    seriesCount: () => db.prepare('SELECT count(*) FROM (SELECT 1 FROM point GROUP BY external_id, field)').pluck().get() as number,
    seriesAfter: (cursor, limit) => after.all(cursor?.[0] ?? '', cursor?.[1] ?? '', limit) as [string, string][],
    points: (externalId, field) => points.all(externalId, field) as StagedPoint[],
    group: (externalId, field) => group.get(externalId, field) as string,
    mixedGroups: () => db.prepare('SELECT 1 FROM point GROUP BY external_id, field HAVING count(DISTINCT grp) > 1 LIMIT 1').get() !== undefined,
    close: () => db.close(),
  };
}

/** Archivgrenze, Datei und Archivtage (`import_run` mit `archive = 1`, veröffentlicht am Ende des Tages) in einer Transaktion. */
export function beginArchive(db: PriceDb, input: { source: string; lastDay: string; setAt: string; fileSha256: string; days: string[]; afterDay?: string | null; snapshot?: ArchiveSnapshot }): void {
  db.transaction(() => {
    db.prepare(`INSERT INTO price_archive (source, last_day, set_at, file_sha256, status) VALUES (?, ?, ?, ?, 'running') ON CONFLICT (source) DO UPDATE SET file_sha256 = excluded.file_sha256, status = 'running', cursor = NULL, result = NULL
      WHERE price_archive.status = 'done' AND price_archive.file_sha256 <> excluded.file_sha256`)
      .run(input.source, dayNumber(input.lastDay), input.setAt, input.fileSha256);
    db.prepare('INSERT INTO meta (key,value) VALUES (?,?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(afterKey(input.source), input.afterDay ?? '');
    if (input.snapshot) db.prepare('INSERT INTO meta (key,value) VALUES (?,?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(snapshotKey(input.source), JSON.stringify(input.snapshot));
    const run = db.prepare(`INSERT INTO import_run (source, day, status, published_at, data_created_at, error_code, archive)
      VALUES (?, ?, 'ok', ?, NULL, NULL, 1) ON CONFLICT (source, day) DO NOTHING`);
    for (const day of input.days) run.run(input.source, day, `${day}T23:59:59.999Z`);
  }).immediate();
}
const OVERLAP = 'ARCHIVE_OVERLAP';
export type ArchiveSeries = { externalId: string; field: string; periods: { from: number; to: number }[]; rows: StagedPoint[] };
/** Ein Stapel ganzer Reihen samt Stand (`cursor` = letzte Reihe) in einer Transaktion: nach einem Abbruch fehlt eine Reihe ganz oder gar nicht. */
export function writeArchiveBatch(db: PriceDb, input: { source: string; currency: string; series: ArchiveSeries[]; cursor?: [string, string] }): void {
  const series = db.prepare(`INSERT INTO price_series (source, external_id, field, currency) VALUES (?, ?, ?, ?)
    ON CONFLICT (source, external_id, field, currency) DO UPDATE SET source = excluded.source RETURNING id`).pluck();
  const coverage = db.prepare('INSERT INTO price_coverage (series_id, from_day, to_day) VALUES (?, ?, ?)');
  const value = db.prepare('INSERT INTO price_value (series_id, day, value_minor) VALUES (?, ?, ?)');
  // Schutz zusätzlich zur Grenze: ein Archivzeitraum überlappt nie einen vorhandenen (eigenen) Zeitraum derselben Reihe.
  const overlap = db.prepare('SELECT 1 FROM price_coverage WHERE series_id = ? AND from_day < ? AND (to_day IS NULL OR to_day > ?)');
  db.transaction(() => {
    for (const s of input.series) {
      const id = series.get(input.source, s.externalId, s.field, input.currency) as number;
      for (const p of s.periods) {
        if (overlap.get(id, p.to, p.from)) throw Object.assign(new Error('Archivzeitraum überlappt einen eigenen Zeitraum'), { code: OVERLAP });
        coverage.run(id, p.from, p.to);
      }
      for (const r of s.rows) value.run(id, r.day, r.minor);
    }
    if (input.cursor) db.prepare('UPDATE price_archive SET cursor = ? WHERE source = ?').run(JSON.stringify(input.cursor), input.source);
  }).immediate();
}
export function finishArchive(db: PriceDb, source: string, result: unknown): void {
  db.prepare("UPDATE price_archive SET status = 'done', cursor = NULL, result = ? WHERE source = ?").run(JSON.stringify(result), source);
}

/** Read-only gap eligibility; coverage crossing the interval counts as already filled too. */
export function archiveGapSeries(db: PriceDb, source: string, currency: string, externalId: string, field: string, boundary: number, savedFirst?: number): { first: number | null; filled: boolean } {
  const id = db.prepare('SELECT id FROM price_series WHERE source = ? AND currency = ? AND external_id = ? AND field = ?').pluck().get(source,currency,externalId,field);
  if (id === undefined) return {first:null,filled:false};
  const first = savedFirst ?? db.prepare('SELECT min(from_day) FROM price_coverage WHERE series_id = ? AND from_day > ?').pluck().get(id,boundary) as number | null;
  const filled = first !== null && Boolean(
    db.prepare('SELECT 1 FROM price_value WHERE series_id = ? AND day > ? AND day < ? LIMIT 1').get(id,boundary,first) ||
    db.prepare('SELECT 1 FROM price_coverage WHERE series_id = ? AND from_day < ? AND (to_day IS NULL OR to_day > ?) LIMIT 1').get(id,first,boundary + 1));
  return {first,filled};
}
export function archiveGapDays(db: PriceDb, source: string): { latest: string | null; ok: number[] } {
  return {
    latest: db.prepare('SELECT max(day) FROM import_run WHERE source = ?').pluck().get(source) as string | null,
    ok: (db.prepare("SELECT day FROM import_run WHERE source = ? AND status = 'ok' ORDER BY day").pluck().all(source) as string[]).map(dayNumber),
  };
}

const gapFirstKey = (source: string) => `source:${source}:gap_first_own`;
/** Freeze F before any gap coverage is inserted; existing entries always win. */
export function archiveGapFirst(db: PriceDb, source: string): Record<string,number> {
  const value = db.prepare('SELECT value FROM meta WHERE key = ?').pluck().get(gapFirstKey(source)) as string | undefined;
  return value ? JSON.parse(value) as Record<string,number> : {};
}
export function rememberArchiveGapFirst(db: PriceDb, source: string, entries: Record<string,number>): void {
  db.transaction(() => {
    const merged = {...entries,...archiveGapFirst(db,source)};
    db.prepare('INSERT INTO meta (key,value) VALUES (?,?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(gapFirstKey(source),JSON.stringify(merged));
  }).immediate();
}

/** Validated existing file only: gap writes never initialize schema/meta or repair unrelated runs. */
export function openArchiveGapWrite(pricesDir: string, gameId: string): PriceDb {
  const db = new Database(priceFilePath(pricesDir,gameId),{fileMustExist:true});
  db.pragma('busy_timeout = 5000'); return db;
}
