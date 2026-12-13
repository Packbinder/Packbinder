import { dayNumber, dayString } from './day';
import type { PriceDb } from './file';
import { outlierThresholdKey } from './outliers';

// Lesende Abfragen auf eine Preisdatei (Spec Preise §4.4). Vorbereitete Anweisungen je Verbindung zwischengespeichert.
// Tage gehen als JJJJ-MM-TT hinein und heraus; die Tabellen speichern Tageszahlen (day.ts).
export type RunRow = { day: string; status: 'ok' | 'error' | 'off'; error_code: string | null };
export type SeriesParams = { source: string; externalId: string; field: string; currency: string };
type Statements = {
  runOn(source: string, day: string): RunRow | undefined;
  latestOk(source: string, day: string): string | undefined;
  /** Tage mit veröffentlichtem `ok`-Import der Quelle in [from, to), aufsteigend (Graph, Spec Preise §4.4 Schritt 3). */
  okDays(source: string, from: string, to: string | null): string[];
  /** Erster veröffentlichter `ok`-Tag, dessen Abruf zu oder nach `at` (ISO-Zeit) lief. */
  firstOkSince(source: string, at: string): string | undefined;
  /** Alle veröffentlichten `ok`-Abrufe der Quelle mit Zeitpunkt, nach Zeitpunkt sortiert (eine Abfrage je Berechnung). */
  okRuns(source: string): { day: string; at: string }[];
  /** `raw`: jüngste Zeile in price_value im Zeitraum, der den Stand enthält. `admitted`: dieselbe Zeile, außer eine abweichende
   * Zulassung zwischen ihr und dem Stand gilt (price_admitted enthält nur Abweichungen vom Rohwert). */
  valueAt(kind: 'raw' | 'admitted', key: SeriesParams, stand: string): { value_minor: number | null; held?: true } | undefined;
  periods(key: SeriesParams): { from_day: string; to_day: string | null }[];
  points(key: SeriesParams): { valid_from: string; value_minor: number | null }[];
  /** Gehaltene Tage innerhalb der Zeiträume (Spec Preise §5): Rohwert, gezählter Durchschnitt und Referenz. */
  suspects(key: SeriesParams): { day: string; value_minor: number; counted_minor: number | null; reference: 'avg7' | 'avg30' | 'v2' }[];
  /** `price_current` der Reihe, nur wenn `stand` der jüngste `ok`-Stand der Quelle ist (Spec Preise §4.4 Schritt 2). */
  current(key: SeriesParams, stand: string): { value_minor: number | null } | undefined;
  /** Wie `current` für viele externe IDs einer (Quelle, Feld, Währung), in Stapeln zu 500 (Wert-Sortierung, Spec TCG-27): Treffer
   * mit ihrem Wert, unbekannte Reihen fehlen; leer, wenn `stand` nicht der jüngste `ok`-Stand ist. */
  currentMany(key: Omit<SeriesParams, 'externalId'>, externalIds: readonly string[], stand: string): Map<string, number | null>;
  /** Beim jüngsten Abruf der Quelle verwendete Ausreißer-Schwelle; `undefined` in Dateien, die sie noch nicht kennen. */
  outlierThreshold(source: string): number | undefined;
};
const cache = new WeakMap<PriceDb, Statements>();
const CURRENT_BATCH = 500;
const CURRENT_SCAN = 5000;
export function readStatements(db: PriceDb): Statements {
  const cached = cache.get(db); if (cached) return cached;
  const runOn = db.prepare('SELECT day, status, error_code FROM import_run WHERE source = ? AND day = ?');
  const latestOk = db.prepare("SELECT day FROM import_run WHERE source = ? AND day <= ? AND status = 'ok' ORDER BY day DESC LIMIT 1").pluck();
  const okDays = db.prepare("SELECT day FROM import_run WHERE source = ? AND status = 'ok' AND day >= ? AND day < ? ORDER BY day").pluck();
  const okRuns = db.prepare("SELECT day, published_at AS at FROM import_run WHERE source = ? AND status = 'ok' ORDER BY published_at, day");
  const firstOkSince = db.prepare("SELECT min(day) FROM import_run WHERE source = ? AND status = 'ok' AND published_at >= ?").pluck();
  const series = db.prepare('SELECT id FROM price_series WHERE source = $source AND external_id = $externalId AND field = $field AND currency = $currency').pluck();
  // Wert innerhalb des Zeitraums, der den Stand enthält: jüngste Zeile mit from_day ≤ day ≤ Stand.
  const raw = db.prepare(`SELECT v.day, v.value_minor FROM price_coverage c JOIN price_value v ON v.series_id = c.series_id AND v.day >= c.from_day AND v.day <= $stand
    WHERE c.series_id = $id AND c.from_day <= $stand AND (c.to_day IS NULL OR $stand < c.to_day) ORDER BY v.day DESC LIMIT 1`);
  const admitted = db.prepare('SELECT value_minor, reason FROM price_admitted WHERE series_id = $id AND day >= $from AND day <= $stand ORDER BY day DESC LIMIT 1');
  const periods = db.prepare('SELECT from_day, to_day FROM price_coverage WHERE series_id = ? ORDER BY from_day');
  // Verlaufspunkte nur innerhalb eines Zeitraums.
  const points = db.prepare(`SELECT v.day, v.value_minor FROM price_value v WHERE v.series_id = ?
    AND EXISTS (SELECT 1 FROM price_coverage c WHERE c.series_id = v.series_id AND c.from_day <= v.day AND (c.to_day IS NULL OR v.day < c.to_day)) ORDER BY v.day`);
  const suspects = db.prepare(`SELECT p.day, p.value_minor, p.counted_minor, p.reference FROM price_suspect p WHERE p.series_id = ?
    AND EXISTS (SELECT 1 FROM price_coverage c WHERE c.series_id = p.series_id AND c.from_day <= p.day AND (c.to_day IS NULL OR p.day < c.to_day)) ORDER BY p.day`);
  const latestOkEver = db.prepare("SELECT max(day) FROM import_run WHERE source = ? AND status = 'ok'").pluck();
  const current = db.prepare('SELECT value_minor FROM price_current WHERE series_id = ?');
  const meta = db.prepare('SELECT value FROM meta WHERE key = ?').pluck();
  const idOf = (key: SeriesParams) => series.get(key) as number | undefined;
  const many = new Map<number, ReturnType<typeof db.prepare<unknown[]>>>();
  // Viele IDs: ein Lauf über alle Reihen von (Quelle, Feld, Währung) ist schneller als Stapel über den Index.
  const currentAll = db.prepare(`SELECT s.external_id AS externalId, k.value_minor AS minor FROM price_series s JOIN price_current k ON k.series_id = s.id
    WHERE s.source = ? AND s.field = ? AND s.currency = ?`);
  const currentOf = (n: number) => {
    let statement = many.get(n);
    if (!statement) {
      statement = db.prepare<unknown[]>(`SELECT s.external_id AS externalId, k.value_minor AS minor FROM price_series s JOIN price_current k ON k.series_id = s.id
        WHERE s.source = ? AND s.field = ? AND s.currency = ? AND s.external_id IN (${Array(n).fill('?').join(',')})`);
      many.set(n, statement);
    }
    return statement;
  };
  const statements: Statements = {
    runOn: (source, day) => runOn.get(source, day) as RunRow | undefined,
    latestOk: (source, day) => latestOk.get(source, day) as string | undefined,
    okDays: (source, from, to) => okDays.all(source, from, to ?? '9999-12-31') as string[],
    okRuns: source => okRuns.all(source) as { day: string; at: string }[],
    firstOkSince: (source, at) => (firstOkSince.get(source, at) as string | null) ?? undefined,
    valueAt(kind, key, standDay) {
      const id = idOf(key); if (id === undefined) return undefined;
      const stand = dayNumber(standDay); const row = raw.get({ id, stand }) as { day: number; value_minor: number | null } | undefined;
      if (!row || kind === 'raw') return row && { value_minor: row.value_minor };
      // `held`: die Summe hält den letzten zugelassenen Wert, weil der Rohwert auffällig ist (Hinweis am Posten, Plan T2.2).
      const deviation = admitted.get({ id, from: row.day, stand }) as { value_minor: number | null; reason: string } | undefined;
      return deviation ? { value_minor: deviation.value_minor, ...(deviation.reason === 'held' && { held: true as const }) } : { value_minor: row.value_minor };
    },
    periods(key) {
      const id = idOf(key); if (id === undefined) return [];
      return (periods.all(id) as { from_day: number; to_day: number | null }[]).map(p => ({ from_day: dayString(p.from_day), to_day: p.to_day === null ? null : dayString(p.to_day) }));
    },
    points(key) {
      const id = idOf(key); if (id === undefined) return [];
      return (points.all(id) as { day: number; value_minor: number | null }[]).map(p => ({ valid_from: dayString(p.day), value_minor: p.value_minor }));
    },
    suspects(key) {
      const id = idOf(key); if (id === undefined) return [];
      return (suspects.all(id) as { day: number; value_minor: number; counted_minor: number | null; reference: 'avg7' | 'avg30' | 'v2' }[]).map(p => ({ ...p, day: dayString(p.day) }));
    },
    current(key, standDay) {
      if (latestOkEver.get(key.source) !== standDay) return undefined;
      const id = idOf(key); return id === undefined ? undefined : current.get(id) as { value_minor: number | null } | undefined;
    },
    currentMany(key, externalIds, standDay) {
      const out = new Map<string, number | null>();
      if (latestOkEver.get(key.source) !== standDay) return out;
      if (externalIds.length > CURRENT_SCAN) {
        const wanted = new Set(externalIds);
        for (const row of currentAll.iterate(key.source, key.field, key.currency) as IterableIterator<{ externalId: string; minor: number | null }>) if (wanted.has(row.externalId)) out.set(row.externalId, row.minor);
        return out;
      }
      for (let i = 0; i < externalIds.length; i += CURRENT_BATCH) {
        const chunk = externalIds.slice(i, i + CURRENT_BATCH);
        for (const row of currentOf(chunk.length).all(key.source, key.field, key.currency, ...chunk) as { externalId: string; minor: number | null }[]) out.set(row.externalId, row.minor);
      }
      return out;
    },
    outlierThreshold(source) {
      const value = meta.get(outlierThresholdKey(source)) as string | undefined;
      return value === undefined ? undefined : Number(value);
    },
  };
  cache.set(db, statements); return statements;
}

/** Eine Lesetransaktion über die ganze Berechnung; geschachtelte Aufrufe teilen die äußere. */
export function beginRead(db: PriceDb): () => void {
  if (db.inTransaction) return () => {};
  db.exec('BEGIN');
  return () => { if (db.open && db.inTransaction) db.exec('COMMIT'); };
}

/** Gibt es seit `at` (ISO-Zeit) einen veröffentlichten `ok`-Import? Für den Health-Zustand nach einer Quarantäne. */
export function okImportSince(db: PriceDb, at: string): boolean {
  return Boolean(db.prepare("SELECT 1 FROM import_run WHERE status = 'ok' AND published_at >= ? LIMIT 1").get(at));
}
