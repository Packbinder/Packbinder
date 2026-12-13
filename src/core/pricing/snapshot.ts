import { setTimeout } from 'node:timers/promises';
import type { UserContext } from '../auth/types';
import type { Db } from '../db/client';
import type { collectionSnapshot, SnapshotCurrency, SnapshotSource } from '../db/schema/pricing';
import { runInReadTransaction, runInTransaction } from '../db/tx';
import { getRuntime } from '../runtime';
import { sourceModules } from '../modules/sources';
import { sourceEnabled } from '../settings';
import { collectionTransaction } from '../collection/commands';
import { fail } from '../collection/rules';
import { hasRestoredSnapshot, replaceSnapshotDay, snapshotAccounts, snapshotValues } from '../userdata/instance/snapshot';
import { calendarDay, type PriceHint } from './import';
import { snapshots } from './repo/snapshots';
import { IMPORTED_SOURCE } from './imported';
import { availableCurrencies, BASE_CURRENCY } from './currency';
import type { ValuedEntry } from './value';

type SnapshotRow = typeof collectionSnapshot.$inferInsert;
// Ein Währungsanteil eines Tagesstands (Spec Preise §7.5): EUR steht in den Spalten der Zeile, weitere Währungen in `currencies`.
type Part = { fallback: number; cost: number; costPieces: number; without: number; sources: Record<string, SnapshotSource>; priceDay: string | null; hint: PriceHint[] };
const emptyPart = (): Part => ({ fallback: 0, cost: 0, costPieces: 0, without: 0, sources: {}, priceDay: null, hint: [] });
// Einstand und Kaufpreis-Ersatz zählen nur in der Kaufpreiswährung des Postens; umgerechnet wird nie.
function addEntry(part: Part, entry: ValuedEntry, currency: string) {
  const own = entry.purchaseCurrency === currency; const purchase = own ? entry.purchaseMinor : null;
  if (own) { part.cost += (entry.purchaseMinor ?? 0) * entry.quantity; if (entry.purchaseMinor !== null) part.costPieces += entry.quantity; }
  if (entry.basis === 'purchase') part.fallback += entry.minor!;
  else if (entry.basis === 'none') part.without += entry.quantity;
  else {
    const source = part.sources[entry.source!] ??= { market_minor: 0, pieces: 0, purchase_minor: 0, pieces_without_purchase: 0 };
    source.market_minor += entry.minor!; source.pieces += entry.quantity; source.purchase_minor += (purchase ?? 0) * entry.quantity;
    if (!purchase) source.pieces_without_purchase += entry.quantity;
  }
  if (entry.priceDay && (!part.priceDay || entry.priceDay < part.priceDay)) part.priceDay = entry.priceDay;
  part.hint = [...new Set([...part.hint, ...entry.hints])];
}
export async function snapshotAll(now = new Date(), opts: { db?: Db; timezone?: string; maxAgeDays?: number; signal?: AbortSignal } = {}) {
  const started = new Date(now.getTime()); const db = opts.db ?? getRuntime().db;
  const timezone = opts.timezone ?? (opts.db ? process.env.TZ ?? 'Europe/Berlin' : getRuntime().config.timezone);
  const maxAgeDays = opts.maxAgeDays ?? (opts.db ? Number(process.env.PRICE_MAX_AGE_DAYS ?? 7) : getRuntime().config.priceMaxAgeDays);
  const day = calendarDay(started, timezone); let recorded = 0; let restored = 0; let failed = 0;
  const accounts = snapshotAccounts(db);
  for (const userId of accounts) {
    opts.signal?.throwIfAborted();
    // #94: Ein Fehler bei einem Konto (etwa `DB_BUSY`) hält die übrigen nicht auf; gezählt wird er ohne Konto-ID, der Tag fehlt nur dort.
    // #102: Bewertet wird in einer Lesetransaktion (fester Stand, keine Schreibsperre), geschrieben danach kurz; ob der Tag inzwischen
    // wiederhergestellt ist, prüft erst die Schreibtransaktion.
    try { const pending = runInReadTransaction(db, tx => {
      if (hasRestoredSnapshot(tx, userId, day)) return null;
      const value = snapshotValues(tx, userId, { now: started, timezone, maxAgeDays });
      const groups = new Map<string, { gameId: string; kind: 'card' | 'sealed'; pieces: number; parts: Map<string, Part> }>();
      for (const [currency, summary] of Object.entries(value.byCurrency)) for (const entry of summary.entries) {
        const key = JSON.stringify([entry.gameId, entry.kind]);
        let group = groups.get(key);
        if (!group) { group = { gameId: entry.gameId, kind: entry.kind, pieces: 0, parts: new Map() }; groups.set(key, group); }
        if (currency === BASE_CURRENCY) group.pieces += entry.quantity;
        let part = group.parts.get(currency); if (!part) { part = emptyPart(); group.parts.set(currency, part); }
        addEntry(part, entry, currency);
      }
      const rows = [...groups.values()].map((g): SnapshotRow => {
        const eur = g.parts.get(BASE_CURRENCY) ?? emptyPart();
        const others = [...g.parts].filter(([c]) => c !== BASE_CURRENCY).map(([c, p]): [string, SnapshotCurrency] => [c, { purchase_fallback_minor: p.fallback, cost_minor: p.cost,
          cost_pieces: p.costPieces, pieces_without_value: p.without, sources: p.sources, price_day: p.priceDay, hint: p.hint }]);
        return { userId, day, gameId: g.gameId, kind: g.kind, purchaseFallbackMinor: eur.fallback, costMinor: eur.cost, costPieces: eur.costPieces, pieces: g.pieces,
          piecesWithoutValue: eur.without, sources: eur.sources, priceDay: eur.priceDay, recordedAt: started.toISOString(), origin: 'job', timezone, hint: eur.hint,
          currencies: others.length ? Object.fromEntries(others) : null };
      });
      return rows;
    });
    runInTransaction(db, tx => {
      if (pending === null || hasRestoredSnapshot(tx, userId, day)) { restored++; return; }
      replaceSnapshotDay(tx, userId, day, pending); recorded++;
    }); } catch (error) {
      failed++; console.warn(`Packbinder: Tagesstand eines Kontos fehlgeschlagen (${error instanceof Error ? error.name : 'unbekannter Fehler'})`);
    }
    // Release SQLite between accounts so other writers can progress.
    await setTimeout(0, undefined, { signal: opts.signal });
  }
  return { day, recorded, restored, failed };
}
// `costKnown`: mindestens ein Stück mit bekanntem Kaufpreis; sonst ist `costMinor` keine Angabe, auch wenn es 0 ist.
// `imported`: der Tag trägt übernommenen Wertverlauf (Quelle `imported`, Spec Karten §3); für die Fußzeile, nie als Quellenname am Wert.
export type SnapshotDayPart = { valueMinor: number | null; costMinor: number | null; costKnown: boolean; pieces: number; piecesWithoutValue: number; market: Record<string, { minor: number; pieces: number }>; purchaseFallbackMinor: number; priceDay: string | null; hints: PriceHint[]; imported: boolean };
/** Ein Tag des Tagesstands: die Felder sind der EUR-Teil; `currencies` die weiteren angebotenen Währungen (nie addiert, Spec Preise §7.5). */
export type SnapshotDay = SnapshotDayPart & { day: string; currencies: Record<string, SnapshotDayPart> };
export async function snapshotSeries(ctx: UserContext, filter: { from: string; to: string; gameId?: string; kind?: 'card' | 'sealed' }): Promise<SnapshotDay[]> {
  function valid(day: string) { return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day; }
  if (!valid(filter.from) || !valid(filter.to)) fail('INVALID_DATE');
  const count = (Date.parse(filter.to) - Date.parse(filter.from)) / 86400000 + 1;
  if (count < 1 || count > 400) fail('INVALID_DATE');
  return collectionTransaction(ctx, scoped => {
    const knownSources = new Set(sourceModules().map(source => source.id));
    // Weitere Währungen nur, solange sie angeboten werden; sonst ausgeblendet, ohne EUR-Ersatz (Spec §7.5).
    const shown = new Set(availableCurrencies(scoped.db!));
    const rows = snapshots(scoped, filter); const points = new Map<string, SnapshotDay>(); const hiddenPriceDays = new Set<string>();
    const empty = (): SnapshotDayPart => ({ valueMinor: 0, costMinor: 0, costKnown: false, pieces: 0, piecesWithoutValue: 0, market: {}, purchaseFallbackMinor: 0, priceDay: null, hints: [], imported: false });
    // Ein Anteil einer Zeile in den Tag aufnehmen; ausgeschaltete oder unbekannte Quellen zählen mit dem damaligen Kaufpreis-Ersatz. Für die
    // reservierte Quelle `imported` gilt der gespeicherte Wert als Marktwert (Spec Karten §3).
    function add(point: SnapshotDayPart, row: { pieces: number; cost: number; costPieces: number | null; without: number; fallback: number; sources: Record<string, SnapshotSource>; priceDay: string | null; hint: PriceHint[] }, hidden: Set<string>, key: string) {
      point.costMinor! += row.cost; point.pieces += row.pieces;
      // Ältere Stände ohne Zählung: ein Einstand über 0 ist bekannt, 0 bleibt unbekannt (nie „geschenkt“ unterstellt).
      point.costKnown ||= row.costPieces !== null ? row.costPieces > 0 : row.cost > 0; point.piecesWithoutValue += row.without; point.purchaseFallbackMinor += row.fallback;
      for (const [source, part] of Object.entries(row.sources)) {
        if (source === IMPORTED_SOURCE || (knownSources.has(source) && sourceEnabled(scoped.db!, source))) { const total = point.market[source] ??= { minor: 0, pieces: 0 }; total.minor += part.market_minor; total.pieces += part.pieces; point.imported ||= source === IMPORTED_SOURCE; }
        else { point.hints.push('source-off'); point.purchaseFallbackMinor += part.purchase_minor; point.piecesWithoutValue += part.pieces_without_purchase; hidden.add(key); }
      }
      // The stored aggregate day cannot be attributed to individual sources.
      if (hidden.has(key)) point.priceDay = null;
      else if (row.priceDay && (!point.priceDay || row.priceDay < point.priceDay)) point.priceDay = row.priceDay;
      point.hints = [...new Set([...point.hints, ...row.hint])];
    }
    const hiddenOther = new Set<string>();
    for (const row of rows) {
      let point = points.get(row.day);
      if (!point) { point = { day: row.day, ...empty(), currencies: {} }; points.set(row.day, point); }
      add(point, { pieces: row.pieces, cost: row.costMinor, costPieces: row.costPieces, without: row.piecesWithoutValue, fallback: row.purchaseFallbackMinor, sources: row.sources, priceDay: row.priceDay, hint: row.hint }, hiddenPriceDays, row.day);
      for (const [currency, part] of Object.entries(row.currencies ?? {})) {
        if (!shown.has(currency)) continue;
        add(point.currencies[currency] ??= empty(), { pieces: row.pieces, cost: part.cost_minor, costPieces: part.cost_pieces, without: part.pieces_without_value, fallback: part.purchase_fallback_minor,
          sources: part.sources, priceDay: part.price_day, hint: part.hint }, hiddenOther, `${row.day}\t${currency}`);
      }
    }
    const total = (point: SnapshotDayPart) => { point.valueMinor = point.pieces === point.piecesWithoutValue ? null : point.purchaseFallbackMinor + Object.values(point.market).reduce((sum, p) => sum + p.minor, 0); };
    return Array.from({ length: count }, (_, n) => {
      const day = new Date(Date.parse(filter.from) + n * 86400000).toISOString().slice(0, 10); const point = points.get(day);
      if (!point) return { day, valueMinor: null, costMinor: null, costKnown: false, pieces: 0, piecesWithoutValue: 0, market: {}, purchaseFallbackMinor: 0, priceDay: null, hints: [], imported: false, currencies: {} };
      total(point); for (const part of Object.values(point.currencies)) total(part);
      return point;
    });
  });
}
