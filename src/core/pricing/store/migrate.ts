import { mkdirSync, statfsSync } from 'node:fs';
import type { Db } from '../../db/client';
import { openPriceFileRead, pricesDirFor, type PriceDb } from '../../db/prices/file';
import { deleteLegacyPointBatch, fileMigratedAt, legacyPointBytes, markFileMigrated, migratedRunCount, writeMigration, type MigratedRun, type MigratedSeries } from '../../db/prices/migrate';
import { readStatements } from '../../db/prices/read';
import { openForImport, type FileRelease } from './files';
import { gamesWithLegacyPoints, legacyFetches, legacySeries, type LegacySeries } from './legacy';
import { gamePricesMarked, globalPricesMigrated, markGameMigrated, markGlobalMigrated, migrationBlocked, pricesMigrated, setMigrationBlocked } from './markers';

// Einmaliger Umzug aus `price_point` in die Preisdateien (Spec Preise §4.5), im Worker vor dem ersten Abruf nach dem Update.
export type MigrationOutcome = { gameId: string; status: 'migrated' | 'verified' | 'done' | 'no-space'; series: number; rows: number; ignoredPoints: number; neededBytes?: number; freeBytes?: number };
export type MigrateOpts = { files?: FileRelease; freeBytes?: (dir: string) => number; now?: Date };
function freeBytesOf(dir: string): number { mkdirSync(dir, { recursive: true }); const s = statfsSync(dir); return Number(s.bavail) * Number(s.bsize); }

// Änderungszeilen aus den alten Tagespunkten: nur an Tagen mit `ok`; ein ok-Tag ohne Punkt einer schon bekannten Reihe wird
// NULL (Fehlstelle), Tage ohne ok sind Abruflücken ohne Zeile. Vor dem ersten Punkt gibt es keinen Zeitraum.
function plan(series: LegacySeries[], fetches: ReturnType<typeof legacyFetches>) {
  const runs: MigratedRun[] = fetches.map(f => ({ source: f.source, day: f.day, status: f.status, publishedAt: f.attemptedAt, dataCreatedAt: f.dataCreatedAt, errorCode: f.status === 'ok' ? f.lastError : f.error ?? f.lastError }));
  const okDays = new Map<string, string[]>();
  for (const f of fetches) if (f.status === 'ok') okDays.set(f.source, [...okDays.get(f.source) ?? [], f.day]);
  const out: MigratedSeries[] = []; let ignoredPoints = 0;
  for (const s of series) {
    const days = okDays.get(s.source) ?? []; const ok = new Set(days);
    for (const day of s.points.keys()) if (!ok.has(day)) ignoredPoints++;
    const first = days.find(day => s.points.has(day)); if (!first) continue;
    const rows: MigratedSeries['rows'] = []; let previous: number | null | undefined;
    for (const day of days) {
      if (day < first) continue;
      const minor = s.points.get(day) ?? null;
      if (previous === undefined || minor !== previous) rows.push({ day, minor });
      previous = minor;
    }
    out.push({ source: s.source, externalId: s.externalId, field: s.field, fromDay: first, rows });
  }
  return { runs, series: out, ignoredPoints };
}

// Gleichheit an jedem alten Tag: der alte Punkt (oder keiner) entspricht Roh- und Summenwert der Preisdatei am selben Stand.
function verify(file: PriceDb, gameId: string, series: LegacySeries[], fetches: ReturnType<typeof legacyFetches>): void {
  if (migratedRunCount(file) !== fetches.length) throw Error(`Umzug ${gameId}: Abweichung bei den Abrufen (${migratedRunCount(file)} statt ${fetches.length})`);
  const q = readStatements(file);
  for (const s of series) {
    const key = { source: s.source, externalId: s.externalId, field: s.field, currency: 'EUR' };
    for (const f of fetches) {
      if (f.source !== s.source || f.status !== 'ok') continue;
      const old = s.points.get(f.day) ?? null;
      for (const kind of ['raw', 'admitted'] as const) {
        const now = q.valueAt(kind, key, f.day)?.value_minor ?? null;
        if (now !== old) throw Error(`Umzug ${gameId}: Abweichung bei ${s.source}/${s.externalId}/${s.field} am ${f.day} (${kind}: ${now} statt ${old})`);
      }
    }
  }
}

/**
 * Umzug eines Spiels, idempotent und an jeder Grenze wiederaufnehmbar: ohne Marker der Preisdatei neu übertragen, mit ihm
 * nur prüfen und markieren; mit Marker der Hauptdatei nichts. Fehlt der doppelte Platz der alten Punkte, bleibt
 * `price_point` für dieses Spiel in Betrieb und die Verwaltung bekommt einen Hinweis.
 */
export async function migrateGamePrices(main: Db, gameId: string, opts: MigrateOpts = {}): Promise<MigrationOutcome> {
  const now = opts.now ?? new Date(); const dir = pricesDirFor(main);
  if (pricesMigrated(main, gameId)) return { gameId, status: 'done', series: 0, rows: 0, ignoredPoints: 0 };
  const series = legacySeries(main, gameId); const fetches = legacyFetches(main, gameId);
  const { db: file } = await openForImport(dir, gameId, { files: opts.files, now });
  try {
    let outcome: MigrationOutcome = { gameId, status: 'verified', series: series.length, rows: 0, ignoredPoints: 0 };
    // Mit Marker der Preisdatei nur prüfen; weichen die Altdaten inzwischen ab, wird neu übertragen statt dauerhaft zu sperren.
    let transfer = !fileMigratedAt(file);
    if (!transfer) { try { verify(file, gameId, series, fetches); } catch { transfer = true; } }
    if (transfer) {
      const neededBytes = 2 * legacyPointBytes(main); const freeBytes = (opts.freeBytes ?? freeBytesOf)(dir);
      if (freeBytes < neededBytes) {
        setMigrationBlocked(main, { gameId, neededBytes, freeBytes, at: now.toISOString() });
        return { ...outcome, status: 'no-space', neededBytes, freeBytes };
      }
      const transfer = plan(series, fetches);
      outcome = { ...outcome, status: 'migrated', series: transfer.series.length, rows: writeMigration(file, transfer), ignoredPoints: transfer.ignoredPoints };
    }
    verify(file, gameId, series, fetches);
    if (!fileMigratedAt(file)) markFileMigrated(file, now);
    markGameMigrated(main, gameId, now);
    if (migrationBlocked(main)?.gameId === gameId) setMigrationBlocked(main, null);
    return outcome;
  } finally { file.close(); }
}

/** Alle Spiele mit alten Punkten, auch ausgeschaltete; ein Fehler bei einem Spiel hält die anderen nicht auf. */
export async function migrateLegacyPrices(main: Db, opts: MigrateOpts = {}): Promise<(MigrationOutcome | { gameId: string; status: 'error'; error: string })[]> {
  if (globalPricesMigrated(main)) return [];
  const results = [];
  for (const gameId of gamesWithLegacyPoints(main)) {
    try { results.push(await migrateGamePrices(main, gameId, opts)); } catch (error) { results.push({ gameId, status: 'error' as const, error: (error as Error).message }); }
  }
  return results;
}

/** Globaler Marker erst, wenn jedes Spiel mit alten Punkten beide Marker hat; danach `price_point` in Stapeln zu 500 leeren. */
export function finishPriceMigration(main: Db, opts: { now?: Date } = {}): { global: boolean; deleted: number } {
  if (!globalPricesMigrated(main)) {
    for (const gameId of gamesWithLegacyPoints(main)) {
      if (!gamePricesMarked(main, gameId)) return { global: false, deleted: 0 };
      const file = openPriceFileRead(pricesDirFor(main), gameId);
      try { if (!file || !fileMigratedAt(file)) return { global: false, deleted: 0 }; } finally { file?.close(); }
    }
    markGlobalMigrated(main, opts.now ?? new Date());
  }
  let deleted = 0;
  for (let n = deleteLegacyPointBatch(main); n > 0; n = deleteLegacyPointBatch(main)) deleted += n;
  return { global: true, deleted };
}
