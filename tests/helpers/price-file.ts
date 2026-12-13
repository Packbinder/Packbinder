import type Database from 'better-sqlite3';
import type { Db } from '../../src/core/db/client';
import { openPriceFileWrite, pricesDirFor } from '../../src/core/db/prices/file';
import { calendarDay } from '../../src/core/pricing/day';
import { beginImport } from '../../src/core/pricing/store/import';
import { markGlobalMigrated } from '../../src/core/pricing/store/markers';

// Lesbare Sichten auf eine Preisdatei nur für Tests: die Tabellen speichern `series_id` und Tageszahlen
// (src/core/db/prices/day.ts), die Sichten zeigen Quelle, ID, Feld, Währung und Tage als JJJJ-MM-TT.
// TEMP-Sichten gehören nur zu dieser Verbindung; die Datei bleibt unverändert.
const DAY = (column: string) => `date(${column} * 86400, 'unixepoch')`;
const SERIES = 's.source, s.external_id, s.field, s.currency';
export function priceViews<T extends Database.Database>(db: T): T {
  db.exec(`
    CREATE TEMP VIEW IF NOT EXISTS v_value AS SELECT ${SERIES}, ${DAY('v.day')} AS valid_from, v.value_minor FROM price_value v JOIN price_series s ON s.id = v.series_id;
    CREATE TEMP VIEW IF NOT EXISTS v_current AS SELECT ${SERIES}, k.value_minor, ${DAY('k.valid_from')} AS valid_from FROM price_current k JOIN price_series s ON s.id = k.series_id;
    CREATE TEMP VIEW IF NOT EXISTS v_coverage AS SELECT ${SERIES}, ${DAY('c.from_day')} AS from_day, CASE WHEN c.to_day IS NULL THEN NULL ELSE ${DAY('c.to_day')} END AS to_day FROM price_coverage c JOIN price_series s ON s.id = c.series_id;
    CREATE TEMP VIEW IF NOT EXISTS v_admitted AS SELECT ${SERIES}, ${DAY('a.day')} AS valid_from, a.value_minor, a.reason FROM price_admitted a JOIN price_series s ON s.id = a.series_id;
    CREATE TEMP VIEW IF NOT EXISTS v_suspect AS SELECT ${SERIES}, ${DAY('p.day')} AS day, p.value_minor, p.counted_minor, p.reference FROM price_suspect p JOIN price_series s ON s.id = p.series_id;`);
  return db;
}

/**
 * Schreibt synthetische Preise eines Tages in die Preisdatei eines Spiels (Katalog-Sortierung, TCG-27): je Quelle ein Import mit
 * Verlauf, Stand `now` (Standard jetzt, also nach den Posten des Tests), Tag heute in der Zeitzone der Preisberechnung.
 * Schaltet die Preisdateien ein (`markGlobalMigrated`). `minor` in Minor; keine echten Preise.
 */
export function writeTestPrices(db: Db, gameId: string, rows: { source: string; externalId: string; field: string; minor: number; currency?: string }[], opts: { now?: Date; day?: string } = {}): void {
  const now = opts.now ?? new Date(); const day = opts.day ?? calendarDay(now, process.env.TZ ?? 'Europe/Berlin');
  markGlobalMigrated(db, new Date('2026-01-01T00:00:00Z'));
  const file = openPriceFileWrite(pricesDirFor(db), gameId);
  try {
    for (const source of [...new Set(rows.map(r => r.source))]) {
      const own = rows.filter(r => r.source === source);
      const job = beginImport(file, { source, currency: own[0].currency ?? 'EUR', scope: own.map(r => ({ externalId: r.externalId, field: r.field, history: true })) });
      for (const r of own) job.add(r.externalId, { [r.field]: r.minor / 100 });
      job.commit({ day, now, dataCreatedAt: null });
    }
  } finally { file.close(); }
}
