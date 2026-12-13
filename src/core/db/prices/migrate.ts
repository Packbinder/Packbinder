import type { Db } from '../client';
import { dayNumber } from './day';
import type { PriceDb } from './file';

// SQL des einmaligen Umzugs aus `price_point` (Spec Preise §4.5): Übertragung je Spiel in einer Transaktion der Preisdatei,
// Leeren der Alttabelle in der Hauptdatei in Stapeln zu höchstens 500 Zeilen.
export type MigratedRun = { source: string; day: string; status: 'ok' | 'error' | 'off'; publishedAt: string; dataCreatedAt: string | null; errorCode: string | null };
export type MigratedSeries = { source: string; externalId: string; field: string; fromDay: string; rows: { day: string; minor: number | null }[] };

/** Leert alle Inhalte (auch Reste eines abgebrochenen Laufs) und schreibt Abrufe, Reihen, Zeilen und Zeiträume neu. Die alten
 * Werte gelten als zugelassen; da price_admitted nur Abweichungen enthält, entsteht dort keine Zeile. */
export function writeMigration(db: PriceDb, input: { runs: MigratedRun[]; series: MigratedSeries[] }): number {
  return db.transaction(() => {
    for (const table of ['price_value', 'price_current', 'price_coverage', 'price_admitted', 'price_suspect', 'price_series', 'import_run', 'import_stage']) db.prepare(`DELETE FROM ${table}`).run();
    db.prepare("DELETE FROM meta WHERE key = 'migrated_at'").run();
    const run = db.prepare('INSERT INTO import_run (source, day, status, published_at, data_created_at, error_code) VALUES ($source, $day, $status, $publishedAt, $dataCreatedAt, $errorCode)');
    for (const r of input.runs) run.run(r);
    const series = db.prepare("INSERT INTO price_series (source, external_id, field, currency) VALUES (?, ?, ?, 'EUR') RETURNING id").pluck();
    const value = db.prepare('INSERT INTO price_value (series_id, day, value_minor) VALUES (?, ?, ?)');
    const coverage = db.prepare('INSERT INTO price_coverage (series_id, from_day, to_day) VALUES (?, ?, NULL)');
    const current = db.prepare('INSERT INTO price_current (series_id, value_minor, valid_from) VALUES (?, ?, ?)');
    let rows = 0;
    for (const s of input.series) {
      const id = series.get(s.source, s.externalId, s.field) as number;
      coverage.run(id, dayNumber(s.fromDay));
      for (const r of s.rows) { value.run(id, dayNumber(r.day), r.minor); rows++; }
      const last = s.rows.at(-1)!; current.run(id, last.minor, dayNumber(last.day));
    }
    return rows;
  }).immediate();
}
export function fileMigratedAt(db: PriceDb): string | null { return (db.prepare("SELECT value FROM meta WHERE key = 'migrated_at'").pluck().get() as string | undefined) ?? null; }
export function markFileMigrated(db: PriceDb, at: Date): void {
  db.prepare("INSERT INTO meta (key, value) VALUES ('migrated_at', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(at.toISOString());
}
export function migratedRunCount(db: PriceDb): number { return db.prepare('SELECT count(*) FROM import_run').pluck().get() as number; }

/** Belegter Platz der Alttabelle samt Index in Bytes (dbstat). */
export function legacyPointBytes(main: Db): number {
  return (main.$client.prepare("SELECT coalesce(sum(pgsize), 0) FROM dbstat WHERE name = 'price_point' OR name LIKE 'sqlite_autoindex_price_point%'").pluck().get() as number) ?? 0;
}
/** Löscht höchstens `limit` alte Punkte in eigener Transaktion; liefert die Zahl gelöschter Zeilen. */
export function deleteLegacyPointBatch(main: Db, limit = 500): number {
  const c = main.$client;
  return c.transaction(() => c.prepare('DELETE FROM price_point WHERE rowid IN (SELECT rowid FROM price_point LIMIT ?)').run(limit).changes).immediate();
}
