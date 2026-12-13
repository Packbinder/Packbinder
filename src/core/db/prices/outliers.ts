import { dayNumber } from './day';
import type { PriceDb } from './file';

// SQL der Ausreißerprüfung (Spec Preise §5, Entscheid Oliver 25.10.2026: ohne Gedächtnis), innerhalb der einen Übernahme-
// Transaktion (import.ts). Die Entscheidung je (Reihe, Tag) ist rein (`decideOutlier` in src/core/pricing/outliers.ts) und liest
// nur Rohwert und Referenzen desselben Tages aus dem Staging. `price_suspect` hält je gehaltenem Tag Rohwert, gezählten
// Durchschnitt und Referenz; `price_admitted` nur Abweichungen vom Rohwert. Der Vortag wird nur gelesen, um zu wissen, ob ohne
// neue Zeile heute schon der gewünschte Wert gälte (Speicher sparen), nie für die Entscheidung.
export type OutlierReferences = ReadonlyMap<string, { base: string; confirm: string | null }>;
export type OutlierConfig = { references: OutlierReferences; threshold: number };
export type OutlierDecide = (input: { value: number | null; avg7: number | null; avg30: number | null; threshold: number }) => { held: boolean; counted: number | null; reference: 'avg7' | 'avg30' | null };
export type OutlierResult = { held: number };

/** Beim jüngsten Abruf der Quelle verwendete Schwelle (`meta`, in derselben Transaktion wie dessen Zulassungen): Summen über
 * `price_current` entscheiden mit ihr, eine neue Instanzschwelle wirkt erst beim nächsten Import (Spec Preise §5). */
export const outlierThresholdKey = (source: string) => `source:${source}:outlier_threshold`;
function storeThreshold(db: PriceDb, source: string, threshold: number): void {
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(outlierThresholdKey(source), String(threshold));
}

const PAGE = 5000;
type Row = { ext: string; id: number; v: number | null; avg30: number | null; avg7: number | null; raw_today: number; prev_day: number | null; prev_raw: number | null; adm_day: number | null; adm: number | null };

/** Prüft alle Wertfeld-Reihen des Imports (Staging mit `history = 1`, offener Zeitraum), seitenweise zu 5.000 Reihen, und hält die
 * verwendete Schwelle in `meta` fest. */
export function applyOutliers(db: PriceDb, p: { s: string; c: string; d: number }, config: OutlierConfig, decide: OutlierDecide): OutlierResult {
  const result: OutlierResult = { held: 0 };
  const page = db.prepare(`SELECT s.external_id AS ext, s.series_id AS id, s.value_minor AS v, b.value_minor AS avg30, k.value_minor AS avg7,
      EXISTS (SELECT 1 FROM price_value t WHERE t.series_id = s.series_id AND t.day = $d) AS raw_today,
      pv.day AS prev_day, pv.value_minor AS prev_raw, pa.day AS adm_day, pa.value_minor AS adm
    FROM import_stage s JOIN price_coverage c ON c.series_id = s.series_id AND c.to_day IS NULL
    LEFT JOIN import_stage b ON b.source = s.source AND b.external_id = s.external_id AND b.field = $base AND b.currency = s.currency
    LEFT JOIN import_stage k ON k.source = s.source AND k.external_id = s.external_id AND k.field = $confirm AND k.currency = s.currency
    LEFT JOIN price_value pv ON pv.series_id = s.series_id
      AND pv.day = (SELECT max(x.day) FROM price_value x WHERE x.series_id = s.series_id AND x.day >= c.from_day AND x.day < $d)
    LEFT JOIN price_admitted pa ON pa.series_id = s.series_id
      AND pa.day = (SELECT max(y.day) FROM price_admitted y WHERE y.series_id = s.series_id AND y.day >= pv.day AND y.day < $d)
    WHERE s.source = $s AND s.currency = $c AND s.field = $f AND s.history = 1 AND s.external_id > $after
    ORDER BY s.external_id LIMIT ${PAGE}`);
  const admitted = db.prepare('INSERT INTO price_admitted (series_id, day, value_minor, reason) VALUES (?, ?, ?, ?)');
  const suspect = db.prepare('INSERT INTO price_suspect (series_id, day, value_minor, counted_minor, reference) VALUES (?, ?, ?, ?, ?)');
  const fields = db.prepare('SELECT DISTINCT field FROM import_stage WHERE source = $s AND currency = $c AND history = 1').pluck().all({ s: p.s, c: p.c }) as string[];
  for (const field of fields) {
    const refs = config.references.get(field) ?? null; let after = '';
    for (;;) {
      const rows = page.all({ ...p, f: field, base: refs?.base ?? null, confirm: refs?.confirm ?? null, after }) as Row[];
      for (const row of rows) {
        const decision = decide({ value: row.v, avg7: refs?.confirm ? row.avg7 : null, avg30: refs ? row.avg30 : null, threshold: config.threshold });
        // Gewünscht: der Durchschnitt an einem gehaltenen Tag, sonst der Rohwert. Ohne neue Zeile gälte heute der Rohwert (neue
        // Rohwert-Zeile) oder der Stand vor D (Rohwert oder seine jüngste Abweichung).
        const previous = row.prev_day === null ? null : row.adm_day !== null ? row.adm : row.prev_raw;
        const wanted = decision.held ? decision.counted : row.v; const implied = row.raw_today ? row.v : previous;
        if (wanted !== implied) admitted.run(row.id, p.d, wanted, decision.held ? 'held' : 'raw');
        if (decision.held) { suspect.run(row.id, p.d, row.v, decision.counted, decision.reference); result.held++; }
      }
      if (rows.length < PAGE) break;
      after = rows[rows.length - 1].ext;
    }
  }
  storeThreshold(db, p.s, config.threshold);
  return result;
}

/** Steht nach einem Umbau von Version 2 noch die Neuberechnung des jüngsten Tages aus? (`upgradeV2` in file.ts) */
export function recomputePending(db: PriceDb): boolean {
  return db.prepare("SELECT 1 FROM meta WHERE key = 'recompute_outliers'").get() !== undefined;
}
export function clearRecomputePending(db: PriceDb): void { db.prepare("DELETE FROM meta WHERE key = 'recompute_outliers'").run(); }

/**
 * Den jüngsten `ok`-Tag einer Quelle zustandslos neu bewerten: Rohwerte aus `price_value`, Referenzen aus `price_current` (sie gehören
 * zu genau diesem Import). Ersetzt Zulassungen und Marken dieses Tages in einer Transaktion. Gibt den Tag zurück, ohne `ok` `null`.
 */
export function recomputeLatestDay(db: PriceDb, source: string, currency: string, config: OutlierConfig, decide: OutlierDecide): string | null {
  const latest = db.prepare("SELECT max(day) FROM import_run WHERE source = ? AND status = 'ok'").pluck().get(source) as string | null;
  if (!latest) return null;
  const p = { s: source, c: currency, d: dayNumber(latest) };
  db.transaction(() => {
    const ofSource = 'series_id IN (SELECT id FROM price_series WHERE source = $s AND currency = $c)';
    for (const table of ['price_admitted', 'price_suspect']) db.prepare(`DELETE FROM ${table} WHERE ${ofSource} AND day = $d`).run(p);
    db.prepare('DELETE FROM import_stage WHERE source = $s').run({ s: source });
    // Wertfeld-Reihen im an diesem Tag offenen Zeitraum mit ihrem Rohwert, dann die Referenzen aus price_current.
    db.prepare(`INSERT INTO import_stage (source, external_id, field, currency, value_minor, history, series_id)
      SELECT r.source, r.external_id, r.field, r.currency,
        (SELECT v.value_minor FROM price_value v WHERE v.series_id = r.id AND v.day >= c.from_day AND v.day <= $d ORDER BY v.day DESC LIMIT 1), 1, r.id
      FROM price_series r JOIN price_coverage c ON c.series_id = r.id AND c.to_day IS NULL AND c.from_day <= $d WHERE r.source = $s AND r.currency = $c`).run(p);
    db.prepare(`INSERT OR IGNORE INTO import_stage (source, external_id, field, currency, value_minor, history, series_id)
      SELECT r.source, r.external_id, r.field, r.currency, k.value_minor, 0, r.id FROM price_series r JOIN price_current k ON k.series_id = r.id
      WHERE r.source = $s AND r.currency = $c`).run(p);
    applyOutliers(db, p, config, decide);
    db.prepare('DELETE FROM import_stage WHERE source = $s').run({ s: source });
  }).immediate();
  return latest;
}
