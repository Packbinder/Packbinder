import type { PriceDb } from './file';
import type { SeriesParams } from './read';

// Profilwechsel abwärts (Spec Preise §2): Daten außerhalb des neuen Umfangs schätzen und auf Bestätigung löschen.
// `history`: Reihen, deren Verlauf bleibt; `current`: Reihen, deren aktueller Wert bleibt (`all`: alle).
export type KeepSeries = { history: SeriesParams[]; current: SeriesParams[] | 'all' };
const HISTORY = ['price_value', 'price_coverage', 'price_admitted', 'price_suspect'] as const;

function ids(db: PriceDb, list: SeriesParams[]): number[] {
  const id = db.prepare('SELECT id FROM price_series WHERE source = $source AND external_id = $externalId AND field = $field AND currency = $currency').pluck();
  return [...new Set(list.map(key => id.get(key) as number | undefined).filter((v): v is number => v !== undefined))];
}

/** Geschätzte Byte außerhalb des Umfangs: je Tabelle ihr Anteil an Zeilen außerhalb, gewichtet mit ihrer Größe (dbstat). */
export function outsideBytes(db: PriceDb, keep: KeepSeries): number {
  const size = db.prepare('SELECT coalesce(sum(pgsize), 0) FROM dbstat WHERE name = ?').pluck();
  const share = (table: string, kept: number[]) => {
    const total = db.prepare(`SELECT count(*) FROM ${table}`).pluck().get() as number; if (!total) return 0;
    const one = db.prepare(`SELECT count(*) FROM ${table} WHERE series_id = ?`).pluck();
    const inside = kept.reduce((sum, id) => sum + (one.get(id) as number), 0);
    return Math.round((size.get(table) as number) * (total - inside) / total);
  };
  const history = ids(db, keep.history);
  let bytes = HISTORY.reduce((sum, table) => sum + share(table, history), 0);
  if (keep.current !== 'all') bytes += share('price_current', ids(db, keep.current));
  return bytes;
}

/** Löscht alles außerhalb des Umfangs in einer Transaktion, dann `VACUUM`; nur der Worker, die App hat ihre Verbindungen geschlossen. */
export function pruneOutside(db: PriceDb, keep: KeepSeries): { rows: number } {
  const history = ids(db, keep.history); const current = keep.current === 'all' ? null : ids(db, keep.current);
  const rows = db.transaction(() => {
    db.exec('CREATE TEMP TABLE IF NOT EXISTS keep_history (id INTEGER PRIMARY KEY); CREATE TEMP TABLE IF NOT EXISTS keep_current (id INTEGER PRIMARY KEY); DELETE FROM keep_history; DELETE FROM keep_current;');
    const addHistory = db.prepare('INSERT INTO keep_history (id) VALUES (?)'); for (const id of history) addHistory.run(id);
    let changes = 0;
    for (const table of HISTORY) changes += db.prepare(`DELETE FROM ${table} WHERE series_id NOT IN (SELECT id FROM keep_history)`).run().changes;
    if (current) {
      const addCurrent = db.prepare('INSERT INTO keep_current (id) VALUES (?)'); for (const id of current) addCurrent.run(id);
      changes += db.prepare('DELETE FROM price_current WHERE series_id NOT IN (SELECT id FROM keep_current)').run().changes;
    }
    // Reihen ohne Wert und ohne Zeitraum braucht niemand mehr; der nächste Import legt sie bei Bedarf neu an.
    changes += db.prepare('DELETE FROM price_series WHERE id NOT IN (SELECT series_id FROM price_current) AND id NOT IN (SELECT series_id FROM price_coverage)').run().changes;
    db.exec('DROP TABLE keep_history; DROP TABLE keep_current;');
    // Der gespeicherte Importzustand (Datenstand und Umfang, `source:<id>:state`) beschreibt die gelöschten Reihen mit: vergessen, damit der
    // nächste Abruf voll lädt statt `unchanged` zu melden (sonst fehlten die Reihen bis zum nächsten Datenstand).
    db.prepare("DELETE FROM meta WHERE key LIKE 'source:%:state'").run();
    return changes;
  }).immediate();
  db.exec('VACUUM'); db.pragma('wal_checkpoint(TRUNCATE)');
  return { rows };
}
