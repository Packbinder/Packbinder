import type { Db } from '../../db/client';
import { isUnreadablePriceFile, pricesDirFor, readQuarantineHistory, type PriceDb } from '../../db/prices/file';
import { priceFiles } from '../../db/prices/files';
import { beginRead, readStatements, type SeriesParams } from '../../db/prices/read';
import type { PriceHint } from '../import';
import { legacyFirstOkSince, legacyHistory, legacyOkRuns, legacyMarketPrice, legacyOkDays } from './legacy';
import { pricesMigrated } from './markers';
import { sourceModules } from '../../modules/sources';
/** Währung der Reihen einer Quelle (Vertrag `currency`, Spec Preise §7.4); unbekannte Quellen und Quellen ohne Preise: EUR. */
export function sourceCurrency(source: string): string { return sourceModules().find(s => s.id === source)?.currency ?? 'EUR'; }

/** Eine Preisreihe eines Spiels: (Quelle, externe ID, Feld); die Währung ist die der Quelle (`sourceCurrency`). */
export type SeriesKey = { gameId: string; source: string; externalId: string; field: string };
/** Wert einer Reihe an Tag D: `priceDay` ist der maßgebliche Abrufstand, nicht der Tag der letzten Änderung. */
export type PriceAtDay = { minor: number | null; priceDay: string | null; hints: PriceHint[]; /** nur `admitted`: Rohwert auffällig, die Summe hält den letzten zugelassenen Wert. */ held?: true };
/** `suspects`: gehaltene Tage (Spec Preise §5, ohne Gedächtnis): Rohwert `minor`, gezählter Durchschnitt `counted` und seine Referenz;
 * `v2` = aus einer Datei der Version 2 übernommene Bewertung (`counted` der damals gezählte Wert, `null` = kein Marktwert). */
export type PriceHistory = { periods: { from: string; to: string | null }[]; points: { day: string; minor: number | null }[]; suspects: { day: string; minor: number; counted: number | null; reference: 'avg7' | 'avg30' | 'v2' }[] };
export type PriceRead = {
  /** Dieselbe Lesesitzung zu einem anderen Stichtag: zwei Tage derselben Berechnung sehen denselben Stand der Datei (Vergleich im Rückblick). */
  atDay(day: string): PriceRead;
  /** Für Summen (Bestandswert, Tagesstand): zugelassener Wert, also der Rohwert außer bei einer Abweichung in `price_admitted`. */
  admitted(key: SeriesKey): PriceAtDay;
  /** Für die Anzeige eines Einzelwerts: Rohwert aus `price_value`. */
  raw(key: SeriesKey): PriceAtDay;
  /** Aktueller Wert aus `price_current`, auch ohne Verlauf (Referenzfelder, Sammler außerhalb des Verlaufsumfangs); nur für den
   * jüngsten `ok`-Stand mit der Altersregel, für frühere Tage kein Wert (Spec Preise §4.4 Schritt 2). Nie für Summen. */
  current(key: SeriesKey): PriceAtDay;
  /** `current` für viele externe IDs einer (Spiel, Quelle, Feld) in einer Abfrage je 500; gleiche Ergebnisse wie einzeln gelesen.
   * Jede gefragte ID steht im Ergebnis (ohne Wert mit `minor: null`). */
  currentMany(key: Omit<SeriesKey, 'externalId'>, externalIds: readonly string[]): Map<string, PriceAtDay>;
  /** Änderungszeilen und Beobachtungszeiträume der Reihe (Graph, Addon-API). */
  history(key: SeriesKey): PriceHistory;
  /** Tage mit erfolgreichem Abruf der Quelle in [from, to): nur dort zeichnet der Graph (Spec Preise §4.4 Schritt 3). */
  okDays(key: SeriesKey, from: string, to: string | null): string[];
  /** Erster erfolgreicher Abruf der Quelle zu oder nach `at` (ISO-Zeit), etwa nach dem eigenen Besitz; `null` ohne einen. */
  firstOkSince(key: SeriesKey, at: string): string | null;
  /** Alle erfolgreichen Abrufe der Quelle (`{ day, at }`, nach Zeitpunkt): für viele Besitzbeginne in einer Berechnung. */
  okRuns(key: SeriesKey): { day: string; at: string }[];
  /** Tag, ab dem die Reihe nach der letzten Quarantäne wieder Preise hat (Spec Preise §4.4 Schritt 3): Tag des ersten
  * `ok`-Imports nach dem letzten Eintrag in `meta.quarantine_history`, sonst `null`. `null` auch im Altadapter oder nach
  * einem Lesefehler. Für den Hinweis „neu aufgebaut seit …“ am Graphen. */
  rebuiltSince(key: SeriesKey): string | null;
  /** Beim jüngsten Abruf der Quelle verwendete Ausreißer-Schwelle (Summen über `current`); `null` in älteren Dateien, im Altadapter
   * und nach einem Lesefehler, dann gilt die Instanzschwelle. */
  outlierThreshold(key: SeriesKey): number | null;
};
export type ReadOpts = { day: string; maxAgeDays: number };
type Stand = { day: string | null; usable: boolean; hints: PriceHint[] };

// Spec Preise §4.4 Schritt 1: maßgeblich ist der Abruf genau von Tag D. `ok` → Stand D; `off` → kein Wert; `error` oder kein
// Abruf an D → jüngster ok-Tag k ≤ D mit D − k ≤ PRICE_MAX_AGE_DAYS, sonst kein Wert, auch wenn dazwischen ein Tag `off`
// lag. Ob die Quelle heute eingeschaltet ist, entscheidet der Aufrufer (Quellen-Schalter).
function stand(db: PriceDb, source: string, opts: ReadOpts): Stand {
  const q = readStatements(db); const run = q.runOn(source, opts.day);
  // Empty scope is an admin diagnostic, never a hint about another account's possessions.
  if (run?.error_code === 'PRICE_SCOPE_EMPTY') return { day: null, usable: false, hints: [] };
  if (run?.status === 'off') return { day: run.day, usable: false, hints: ['source-off'] };
  if (run?.status === 'ok') return { day: run.day, usable: true, hints: run.error_code ? ['fetch-failed'] : [] };
  const ok = q.latestOk(source, opts.day);
  if (!ok) return { day: null, usable: false, hints: run ? ['stale'] : [] };
  if ((Date.parse(opts.day) - Date.parse(ok)) / 86400000 > opts.maxAgeDays) return { day: ok, usable: false, hints: ['stale'] };
  return { day: ok, usable: true, hints: run ? ['fetch-failed'] : [] };
}

const NONE: Stand = { day: null, usable: false, hints: [] };
/**
 * Leser einer Preisdatei. Ein Lesefehler, der die Datei unbrauchbar macht (beschädigte Seite, fehlende Tabelle oder Spalte),
 * schließt ihre Verbindung, markiert das Spiel als `broken` (Health) und liefert für den Rest der Berechnung keinen Wert;
 * die Quarantäne übernimmt der Worker. Belegt (`SQLITE_BUSY`) und andere Betriebsfehler werfen weiter.
 */
function fileReader(file: PriceDb | null, opts: ReadOpts, onBroken: () => void) {
  let db = file;
  const guard = <T>(fn: (db: PriceDb) => T, fallback: T): T => {
    if (!db) return fallback;
    try { return fn(db); } catch (error) { if (!isUnreadablePriceFile(error)) throw error; db = null; onBroken(); return fallback; }
  };
  const stands = new Map<string, Stand>();
  const standOf = (source: string) => { let s = stands.get(source); if (!s) { s = guard(d => stand(d, source, opts), NONE); stands.set(source, s); } return s; };
  const params = (key: SeriesKey): SeriesParams => ({ source: key.source, externalId: key.externalId, field: key.field, currency: sourceCurrency(key.source) });
  const at = (kind: 'raw' | 'admitted') => (key: SeriesKey): PriceAtDay => {
    const s = standOf(key.source);
    if (!s.usable) return { minor: null, priceDay: s.day, hints: [...s.hints] };
    const value = guard(d => readStatements(d).valueAt(kind, params(key), s.day!), undefined);
    return db ? { minor: value?.value_minor ?? null, priceDay: s.day, hints: [...s.hints], ...(value?.held && { held: true as const }) } : { minor: null, priceDay: null, hints: [] };
  };
  const current = (key: SeriesKey): PriceAtDay => {
    const s = standOf(key.source);
    if (!s.usable) return { minor: null, priceDay: s.day, hints: [...s.hints] };
    const minor = guard(d => readStatements(d).current(params(key), s.day!)?.value_minor ?? null, null);
    return db ? { minor, priceDay: s.day, hints: [...s.hints] } : { minor: null, priceDay: null, hints: [] };
  };
  const currentMany = (key: Omit<SeriesKey, 'externalId'>, externalIds: readonly string[]): Map<string, PriceAtDay> => {
    const s = standOf(key.source); const out = new Map<string, PriceAtDay>();
    const values = s.usable ? guard(d => readStatements(d).currentMany({ source: key.source, field: key.field, currency: sourceCurrency(key.source) }, externalIds, s.day!), new Map<string, number | null>()) : new Map<string, number | null>();
    for (const id of externalIds) {
      out.set(id, !s.usable ? { minor: null, priceDay: s.day, hints: [...s.hints] } : db ? { minor: values.get(id) ?? null, priceDay: s.day, hints: [...s.hints] } : { minor: null, priceDay: null, hints: [] });
    }
    return out;
  };
  return {
    admitted: at('admitted'), raw: at('raw'), current, currentMany,
    okDays: (key: SeriesKey, from: string, to: string | null) => guard(d => readStatements(d).okDays(key.source, from, to), [] as string[]),
    okRuns: (key: SeriesKey) => guard(d => readStatements(d).okRuns(key.source), [] as { day: string; at: string }[]),
    outlierThreshold: (key: SeriesKey) => guard(d => readStatements(d).outlierThreshold(key.source) ?? null, null),
    firstOkSince: (key: SeriesKey, at: string) => guard(d => readStatements(d).firstOkSince(key.source, at) ?? null, null),
    rebuiltSince(key: SeriesKey): string | null {
      return guard(d => {
        const last = readQuarantineHistory(d).at(-1);
        if (!last) return null;
        // Ab dem letzten Quarantäneeintrag: der erste `ok`-Import danach beginnt die neue Preisreihe.
        return readStatements(d).firstOkSince(key.source, last.at)?.slice(0, 10) ?? null;
      }, null);
    },
    history(key: SeriesKey): PriceHistory {
      return guard(d => {
        const q = readStatements(d);
        return { periods: q.periods(params(key)).map(p => ({ from: p.from_day, to: p.to_day })), points: q.points(params(key)).map(p => ({ day: p.valid_from, minor: p.value_minor })),
          suspects: q.suspects(params(key)).map(p => ({ day: p.day, minor: p.value_minor, counted: p.counted_minor, reference: p.reference })) };
      }, { periods: [], points: [], suspects: [] });
    },
  };
}

// Übergangsmodus (Spec Preise §4.5): ein noch nicht umgezogenes Spiel liest über den Altadapter aus der Hauptdatei,
// innerhalb der Transaktion des Aufrufers.
function legacyReader(main: Db, opts: ReadOpts): ReturnType<typeof fileReader> {
  const at = (key: SeriesKey) => legacyMarketPrice(main, { ...key, day: opts.day }, opts.maxAgeDays);
  return { admitted: at, raw: at, current: at, currentMany: (key, ids) => new Map(ids.map(externalId => [externalId, at({ ...key, externalId })])), history: key => legacyHistory(main, key), okDays: (key, from, to) => legacyOkDays(main, key, from, to), firstOkSince: (key, since) => legacyFirstOkSince(main, key, since), okRuns: key => legacyOkRuns(main, key), rebuiltSince: () => null, outlierThreshold: () => null };
}

/**
 * Eine Berechnung mit Preisen (Bestandswert, Tagesstand eines Kontos, eine Seite): je beteiligter Preisdatei genau eine
 * Lesetransaktion, begonnen beim ersten Zugriff und beendet nach `fn`. Ein Import, der zwischendurch veröffentlicht,
 * mischt sich so nie in dieselbe Summe. `fn` ist synchron; fehlende Dateien liefern keinen Wert.
 */
export function withPriceRead<T>(main: Db, opts: ReadOpts, fn: (read: PriceRead) => T extends PromiseLike<unknown> ? never : T): T {
  const files = priceFiles(pricesDirFor(main)); const readers = new Map<string, ReturnType<typeof fileReader>>(); const ends: (() => void)[] = []; const begun = new Set<string>();
  const reader = (gameId: string, at: ReadOpts) => {
    const cacheKey = `${gameId}\t${at.day}`;
    let r = readers.get(cacheKey);
    if (!r) {
      if (!pricesMigrated(main, gameId)) r = legacyReader(main, at);
      else {
        const db = files.read(gameId);
        // Je Datei eine Lesetransaktion, auch wenn die Berechnung zwei Stichtage liest (`atDay`).
        if (db && !begun.has(gameId)) { begun.add(gameId); ends.push(beginRead(db)); }
        r = fileReader(db, at, () => files.markBroken(gameId));
      }
      readers.set(cacheKey, r);
    }
    return r;
  };
  const session = (stand: ReadOpts): PriceRead => ({
    admitted: key => reader(key.gameId, stand).admitted(key), raw: key => reader(key.gameId, stand).raw(key), current: key => reader(key.gameId, stand).current(key),
      currentMany: (key, ids) => reader(key.gameId, stand).currentMany(key, ids),
      history: key => reader(key.gameId, stand).history(key), okDays: (key, from, to) => reader(key.gameId, stand).okDays(key, from, to), firstOkSince: (key, at) => reader(key.gameId, stand).firstOkSince(key, at), okRuns: key => reader(key.gameId, stand).okRuns(key), rebuiltSince: key => reader(key.gameId, stand).rebuiltSince(key),
      outlierThreshold: key => reader(key.gameId, stand).outlierThreshold(key),
    atDay: day => session({ ...stand, day }) });
  try {
    return fn(session(opts));
  } finally { for (const end of ends) end(); }
}
