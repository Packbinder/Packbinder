import { dayNumber } from './day';
import type { PriceDb } from './file';
import { applyOutliers, type OutlierConfig, type OutlierDecide, type OutlierResult } from './outliers';

// SQL des Preisimports (Spec Preise §4.2/§4.3). Vorbereiten in kleinen Transaktionen nach `import_stage`,
// Übernehmen in genau einer synchronen Transaktion. Die Übernahme arbeitet mengenweise in SQLite, ohne Reihen in den
// Heap zu holen; die Spec-Grenze „Seiten zu 5.000 Reihen“ für den Vergleich ist damit erfüllt, weil nichts seitenweise
// in JavaScript verglichen werden muss.
// Reihen der Quelle und Währung (price_series); alle Verlaufs- und Zustandstabellen schlüsseln über series_id und Tageszahl.
const OF_SOURCE = 'series_id IN (SELECT id FROM price_series WHERE source = $s AND currency = $c)';
// Tage nach der Archivgrenze der Quelle (Spec Umzug §3): Archivzeilen gehören nie zum Stand eines eigenen Abrufs.
const AFTER_ARCHIVE = 'coalesce((SELECT last_day FROM price_archive WHERE source = $s), -1)';

export type StageStatements = { clear(): void; scope(externalId: string, field: string, history: boolean): void; value(externalId: string, field: string, minor: number | null): void; flush(): void; matched(): number };
/** Schreibt Umfang und Werte gepuffert; je `batch` Anweisungen eine eigene kleine Transaktion. */
export function stageStatements(db: PriceDb, source: string, currency: string, batch = 2000): StageStatements {
  const scope = db.prepare('INSERT INTO import_stage (source, external_id, field, currency, value_minor, history) VALUES (?, ?, ?, ?, NULL, ?) ON CONFLICT (source, external_id, field, currency) DO UPDATE SET history = max(history, excluded.history)');
  const value = db.prepare('UPDATE import_stage SET value_minor = ? WHERE source = ? AND external_id = ? AND field = ? AND currency = ?');
  let pending: (() => void)[] = []; let matches = 0;
  const flush = () => { const work = pending; pending = []; if (work.length) db.transaction(() => { for (const fn of work) fn(); }).immediate(); };
  const push = (fn: () => void) => { pending.push(fn); if (pending.length >= batch) flush(); };
  return {
    clear() { db.prepare('DELETE FROM import_stage').run(); },
    scope(externalId, field, history) { push(() => scope.run(source, externalId, field, currency, history ? 1 : 0)); },
    value(externalId, field, minor) { push(() => { matches += value.run(minor, source, externalId, field, currency).changes; }); },
    matched() { flush(); return matches; },
    flush,
  };
}

/** `state`: Datenstand und Umfang des vollständigen Imports (Quellen mit `priceGuideVersion`), in derselben Transaktion in `meta`. */
export type CommitInput = { source: string; currency: string; day: string; publishedAt: string; dataCreatedAt: string | null; state?: string };
const stateKey = (source: string) => `source:${source}:state`;
/** Erster eigener erfolgreicher Abruf je Quelle, dauerhaft (ein späteres `off` desselben Tages überschreibt `import_run`, nicht diesen
 * Eintrag); begrenzt den Archiv-Import (Spec Umzug §3). */
export const firstOkKey = (source: string) => `source:${source}:first_ok`;
/** Repair old empty successful runs on the writer path; real series and archive runs are never changed. */
export function repairEmptyImports(db: PriceDb): void {
  db.transaction(() => {
    const sources = new Set((db.prepare("SELECT DISTINCT source FROM import_run WHERE archive = 0 AND (status = 'ok' OR error_code = 'PRICE_SCOPE_EMPTY')").pluck().all() as string[]));
    for (const { key } of db.prepare("SELECT key FROM meta WHERE key LIKE 'source:%:first_ok' OR key LIKE 'source:%:state'").all() as { key: string }[]) {
      const match = /^source:(.+):(first_ok|state)$/.exec(key); if (match) sources.add(match[1]);
    }
    const exists = db.prepare('SELECT 1 FROM price_series WHERE source = ? LIMIT 1');
    for (const source of sources) {
      if (exists.get(source)) continue;
      db.prepare('DELETE FROM meta WHERE key IN (?, ?)').run(firstOkKey(source), stateKey(source));
      db.prepare("DELETE FROM import_run WHERE source = ? AND archive = 0 AND (status = 'ok' OR error_code = 'PRICE_SCOPE_EMPTY')").run(source);
    }
  }).immediate();
}
/** Zuletzt vollständig importierter Datenstand einer Quelle (`meta`), `null` ohne einen. */
export function sourceState(db: PriceDb, source: string): string | null {
  return (db.prepare('SELECT value FROM meta WHERE key = ?').pluck().get(stateKey(source)) as string | undefined) ?? null;
}
/**
 * Datenstand unverändert (Spec Preise §7.2): Tag D gilt als `ok` ohne neue Werte, mit dem Datenstand des letzten `ok`. Ein vorhandenes
 * `ok` von D behält seinen Datenstand (`data_created_at`), bekommt aber den neuen Prüfzeitpunkt (`published_at`): ein Konto, das nach dem
 * ersten Abruf eingetragen hat, sieht den Wert ab dieser Prüfung (Spec §2). `false`, wenn es noch kein `ok` gibt (dann vollständig laden).
 * Eigene kleine Transaktion.
 */
export function recordUnchanged(db: PriceDb, input: { source: string; day: string; publishedAt: string }): boolean {
  return db.transaction(() => {
    const later = db.prepare('SELECT max(day) FROM import_run WHERE source = $s AND day > $day').pluck().get({ s: input.source, day: input.day });
    if (later) throw Error(`Preisimport für ${input.day} abgelehnt: ${input.source} hat schon einen Stand vom ${String(later)}`);
    const ok = db.prepare("SELECT data_created_at FROM import_run WHERE source = ? AND status = 'ok' ORDER BY day DESC LIMIT 1").get(input.source) as { data_created_at: string | null } | undefined;
    if (!ok) return false;
    db.prepare(`INSERT INTO import_run (source, day, status, published_at, data_created_at, error_code) VALUES ($s, $day, 'ok', $at, $created, NULL)
      ON CONFLICT (source, day) DO UPDATE SET status = 'ok', published_at = max(import_run.published_at, excluded.published_at),
        data_created_at = CASE WHEN import_run.status = 'ok' THEN import_run.data_created_at ELSE excluded.data_created_at END, error_code = NULL`)
      .run({ s: input.source, day: input.day, at: input.publishedAt, created: ok.data_created_at });
    return true;
  }).immediate();
}
export type CommitResult = { stored: number; changed: number; opened: number; closed: number; outliers?: OutlierResult };
/** Übernahme eines vorbereiteten Imports: eine synchrone Transaktion, Leser sehen vorher alles Alte, danach alles Neue. */
export function commitStage(db: PriceDb, input: CommitInput, outliers?: { config: OutlierConfig; decide: OutlierDecide }): CommitResult {
  const p = { s: input.source, c: input.currency, d: dayNumber(input.day) };
  return db.transaction(() => {
    const later = db.prepare('SELECT max(day) FROM import_run WHERE source = $s AND day > $day').pluck().get({ s: p.s, day: input.day });
    if (later) throw Error(`Preisimport für ${input.day} abgelehnt: ${input.source} hat schon einen Stand vom ${String(later)}`);
    // Reihen anlegen, die es noch nicht gibt, und im Staging auflösen.
    db.prepare(`INSERT INTO price_series (source, external_id, field, currency) SELECT source, external_id, field, currency FROM import_stage
      WHERE source = $s AND currency = $c ON CONFLICT (source, external_id, field, currency) DO NOTHING`).run({ s: p.s, c: p.c });
    db.prepare(`UPDATE import_stage AS t SET series_id = (SELECT r.id FROM price_series r WHERE r.source = t.source AND r.external_id = t.external_id
      AND r.field = t.field AND r.currency = t.currency) WHERE t.source = $s AND t.currency = $c`).run({ s: p.s, c: p.c });
    // Wiederholung am selben Tag: zuerst alle Ergebnisse des Tages verwerfen, dann aus dem Stand vor D neu rechnen.
    if (db.prepare('SELECT 1 FROM import_run WHERE source = $s AND day = $day').get({ s: p.s, day: input.day })) {
      for (const table of ['price_value', 'price_admitted', 'price_suspect']) db.prepare(`DELETE FROM ${table} WHERE ${OF_SOURCE} AND day = $d`).run(p);
      db.prepare(`DELETE FROM price_coverage WHERE ${OF_SOURCE} AND from_day = $d`).run(p);
      // Ein Archivzeitraum endet höchstens am ersten eigenen Tag; er bleibt geschlossen, und `price_current` fällt nie auf einen Archivwert zurück.
      db.prepare(`UPDATE price_coverage SET to_day = NULL WHERE ${OF_SOURCE} AND to_day = $d AND from_day > ${AFTER_ARCHIVE}`).run(p);
      db.prepare(`UPDATE price_current AS k SET (value_minor, valid_from) = (SELECT v.value_minor, v.day FROM price_value v WHERE v.series_id = k.series_id AND v.day < $d AND v.day > ${AFTER_ARCHIVE} ORDER BY v.day DESC LIMIT 1)
        WHERE k.${OF_SOURCE} AND k.valid_from = $d AND EXISTS (SELECT 1 FROM price_value v WHERE v.series_id = k.series_id AND v.day < $d AND v.day > ${AFTER_ARCHIVE})`).run(p);
      db.prepare(`DELETE FROM price_current WHERE ${OF_SOURCE} AND valid_from = $d`).run(p);
    }
    // Zeiträume: Austritt schließt, Eintritt öffnet (halboffen [from_day, to_day)).
    // NOT IN statt NOT EXISTS: SQLite bildet die Menge des Stagings einmal (import_stage hat keinen Index auf series_id).
    const closed = db.prepare(`UPDATE price_coverage SET to_day = $d WHERE ${OF_SOURCE} AND to_day IS NULL
      AND series_id NOT IN (SELECT series_id FROM import_stage WHERE source = $s AND currency = $c AND history = 1 AND series_id IS NOT NULL)`).run(p).changes;
    const opened = db.prepare(`INSERT INTO price_coverage (series_id, from_day, to_day)
      SELECT s.series_id, $d, NULL FROM import_stage s WHERE s.source = $s AND s.currency = $c AND s.history = 1
      AND NOT EXISTS (SELECT 1 FROM price_coverage c WHERE c.series_id = s.series_id AND c.to_day IS NULL)`).run(p).changes;
    // Zeilen nur bei Änderung gegenüber der jüngsten Zeile desselben Zeitraums, NULL eingeschlossen; Anfangspunkt immer.
    const changed = db.prepare(`INSERT INTO price_value (series_id, day, value_minor)
      SELECT s.series_id, $d, s.value_minor FROM import_stage s JOIN price_coverage c ON c.series_id = s.series_id AND c.to_day IS NULL
      WHERE s.source = $s AND s.currency = $c AND s.history = 1 AND (c.from_day = $d
        OR NOT EXISTS (SELECT 1 FROM price_value v WHERE v.series_id = s.series_id AND v.day >= c.from_day AND v.day < $d)
        OR (SELECT v.value_minor FROM price_value v WHERE v.series_id = s.series_id AND v.day >= c.from_day AND v.day < $d ORDER BY v.day DESC LIMIT 1) IS NOT s.value_minor)`).run(p).changes - opened;
    // Ausreißer (Spec §5): bei jedem erfolgreichen Import, auch bei unverändertem Wert; price_admitted nur mit Abweichungen.
    // Ohne Einstellungen (Tests, E2E-Preise) ist jeder Rohwert zugelassen.
    const checked = outliers ? applyOutliers(db, p, outliers.config, outliers.decide) : undefined;
    db.prepare(`INSERT INTO price_current (series_id, value_minor, valid_from)
      SELECT s.series_id, s.value_minor, CASE WHEN s.history = 1 THEN (SELECT max(v.day) FROM price_value v WHERE v.series_id = s.series_id AND v.day <= $d) ELSE $d END
      FROM import_stage s WHERE s.source = $s AND s.currency = $c
      ON CONFLICT (series_id) DO UPDATE SET value_minor = excluded.value_minor,
        valid_from = CASE WHEN price_current.value_minor IS excluded.value_minor AND price_current.valid_from < excluded.valid_from THEN price_current.valid_from ELSE excluded.valid_from END`).run(p);
    // price_current ist der Stand des jüngsten Imports: Reihen außerhalb des Umfangs verlieren ihn (kein veralteter aktueller Wert).
    db.prepare(`DELETE FROM price_current WHERE ${OF_SOURCE} AND series_id NOT IN (SELECT series_id FROM import_stage WHERE source = $s AND currency = $c AND series_id IS NOT NULL)`).run(p);
    const stored = db.prepare('SELECT count(*) FROM import_stage WHERE source = $s AND currency = $c AND value_minor IS NOT NULL').pluck().get({ s: p.s, c: p.c }) as number;
    db.prepare(`INSERT INTO import_run (source, day, status, published_at, data_created_at, error_code) VALUES ($s, $d, 'ok', $at, $created, NULL)
      ON CONFLICT (source, day) DO UPDATE SET status = 'ok', published_at = excluded.published_at, data_created_at = excluded.data_created_at, error_code = NULL`)
      .run({ s: p.s, d: input.day, at: input.publishedAt, created: input.dataCreatedAt });
    if (input.state !== undefined) db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(stateKey(input.source), input.state);
    db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = min(meta.value, excluded.value)').run(firstOkKey(input.source), input.day);
    db.prepare('DELETE FROM import_stage WHERE source = $s').run({ s: p.s });
    return { stored, changed, opened, closed, ...(checked && { outliers: checked }) };
  }).immediate();
}

/** Fehlgeschlagener oder ausgeschalteter Abruf, eigene kleine Transaktion. Ein Fehler nach einem `ok` desselben Tages erhält das `ok`. */
export function recordRun(db: PriceDb, input: { source: string; day: string; status: 'error' | 'off'; publishedAt: string; errorCode: string | null }): void {
  db.prepare(`INSERT INTO import_run (source, day, status, published_at, data_created_at, error_code) VALUES ($source, $day, $status, $publishedAt, NULL, $errorCode)
    ON CONFLICT (source, day) DO UPDATE SET error_code = excluded.error_code,
      status = CASE WHEN import_run.status = 'ok' AND excluded.status = 'error' THEN 'ok' ELSE excluded.status END,
      published_at = CASE WHEN import_run.status = 'ok' AND excluded.status = 'error' THEN import_run.published_at ELSE excluded.published_at END,
      data_created_at = CASE WHEN import_run.status = 'ok' AND excluded.status = 'error' THEN import_run.data_created_at ELSE NULL END`).run(input);
}
