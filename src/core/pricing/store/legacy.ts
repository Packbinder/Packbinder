import { and, asc, desc, eq, gte, lte } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { catalogItem, catalogPriceKey } from '../../db/schema/catalog';
import { priceFetch, pricePoint } from '../../db/schema/pricing';
import type { PriceHint } from '../import';
import type { PriceAtDay, PriceHistory, SeriesKey } from './read';

// Altadapter (Spec Preise §4.5): der bisherige Leseweg über `price_point`, ausschließlich für Spiele, die noch nicht umgezogen
// sind (ohne globalen Marker); neue Punkte entstehen dort nicht mehr. Zusammen mit dem Umzug die einzige Stelle, die
// `price_point` berührt.

/** Wert an Tag D wie vor dem Umzug: ein Punkt je Abruftag, Rückfall bei Fehlern mit Altersgrenze. */
export function legacyMarketPrice(db: Db, key: SeriesKey & { day: string }, maxAgeDays: number): PriceAtDay {
  const fetchKey = and(eq(priceFetch.source, key.source), eq(priceFetch.gameId, key.gameId), lte(priceFetch.day, key.day));
  let latest = db.select().from(priceFetch).where(fetchKey).orderBy(desc(priceFetch.day)).get();
  if (!latest) return { minor: null, priceDay: null, hints: [] };
  if (latest.status === 'off') return { minor: null, priceDay: latest.day, hints: ['source-off'] };
  const hints: PriceHint[] = [];
  if (latest.status === 'error') {
    latest = db.select().from(priceFetch).where(and(fetchKey, eq(priceFetch.status, 'ok'))).orderBy(desc(priceFetch.day)).get();
    if (!latest || (Date.parse(key.day) - Date.parse(latest.day)) / 86400000 > maxAgeDays) return { minor: null, priceDay: latest?.day ?? null, hints: ['stale'] };
    hints.push('fetch-failed');
  } else if (latest.lastError) hints.push('fetch-failed');
  const point = db.select().from(pricePoint).where(and(eq(pricePoint.source, key.source), eq(pricePoint.externalId, key.externalId), eq(pricePoint.field, key.field), eq(pricePoint.day, latest.day), eq(pricePoint.currency, 'EUR'))).get();
  return { minor: point?.valueMinor ?? null, priceDay: latest.day, hints };
}

/** Alte Punkte einer Reihe als Verlauf; ein Zeitraum ab dem ersten Punkt. */
export function legacyHistory(db: Db, key: SeriesKey): PriceHistory {
  const points = db.select().from(pricePoint).where(and(eq(pricePoint.source, key.source), eq(pricePoint.externalId, key.externalId), eq(pricePoint.field, key.field), eq(pricePoint.currency, 'EUR'))).orderBy(asc(pricePoint.day)).all();
  return { periods: points.length ? [{ from: points[0].day, to: null }] : [], points: points.map(p => ({ day: p.day, minor: p.valueMinor })), suspects: [] };
}

/** Tage mit `ok`-Abruf der Quelle für das Spiel in [from, to) aus dem alten `price_fetch`. */
export function legacyOkDays(db: Db, key: SeriesKey, from: string, to: string | null): string[] {
  return db.select({ day: priceFetch.day }).from(priceFetch).where(and(eq(priceFetch.gameId, key.gameId), eq(priceFetch.source, key.source), eq(priceFetch.status, 'ok'))).orderBy(asc(priceFetch.day)).all()
    .map(r => r.day).filter(day => day >= from && (to === null || day < to));
}

/** Alle `ok`-Abrufe der Quelle für das Spiel mit Zeitpunkt, nach Zeitpunkt sortiert. */
export function legacyOkRuns(db: Db, key: SeriesKey): { day: string; at: string }[] {
  return db.select({ day: priceFetch.day, at: priceFetch.attemptedAt }).from(priceFetch).where(and(eq(priceFetch.gameId, key.gameId), eq(priceFetch.source, key.source), eq(priceFetch.status, 'ok')))
    .orderBy(asc(priceFetch.attemptedAt), asc(priceFetch.day)).all();
}
/** Erster `ok`-Abruf der Quelle für das Spiel, der zu oder nach `at` (ISO-Zeit) lief; `null` ohne einen. */
export function legacyFirstOkSince(db: Db, key: SeriesKey, at: string): string | null {
  return db.select({ day: priceFetch.day }).from(priceFetch).where(and(eq(priceFetch.gameId, key.gameId), eq(priceFetch.source, key.source), eq(priceFetch.status, 'ok'), gte(priceFetch.attemptedAt, at)))
    .orderBy(asc(priceFetch.day)).limit(1).get()?.day ?? null;
}

export type LegacySeries = { source: string; externalId: string; field: string; points: Map<string, number> };
/** Alte Punkte eines Spiels je Reihe; ein Punkt gehört zum Spiel, wenn ein Preis-Schlüssel eines Objekts dieses Spiels auf ihn zeigt. */
export function legacySeries(db: Db, gameId: string): LegacySeries[] {
  const rows = db.selectDistinct({ source: pricePoint.source, externalId: pricePoint.externalId, field: pricePoint.field, day: pricePoint.day, valueMinor: pricePoint.valueMinor }).from(pricePoint)
    .innerJoin(catalogPriceKey, and(eq(catalogPriceKey.source, pricePoint.source), eq(catalogPriceKey.externalId, pricePoint.externalId), eq(catalogPriceKey.field, pricePoint.field)))
    .innerJoin(catalogItem, and(eq(catalogItem.id, catalogPriceKey.itemId), eq(catalogItem.gameId, gameId)))
    .where(eq(pricePoint.currency, 'EUR')).orderBy(pricePoint.source, pricePoint.externalId, pricePoint.field, pricePoint.day).all();
  const series = new Map<string, LegacySeries>();
  for (const row of rows) {
    const id = JSON.stringify([row.source, row.externalId, row.field]);
    let s = series.get(id); if (!s) { s = { source: row.source, externalId: row.externalId, field: row.field, points: new Map() }; series.set(id, s); }
    s.points.set(row.day, row.valueMinor);
  }
  return [...series.values()];
}
export function legacyFetches(db: Db, gameId: string) { return db.select().from(priceFetch).where(eq(priceFetch.gameId, gameId)).orderBy(priceFetch.source, priceFetch.day).all(); }
/** Spiele, denen mindestens ein alter Punkt gehört. */
export function gamesWithLegacyPoints(db: Db): string[] {
  return db.selectDistinct({ gameId: catalogItem.gameId }).from(pricePoint)
    .innerJoin(catalogPriceKey, and(eq(catalogPriceKey.source, pricePoint.source), eq(catalogPriceKey.externalId, pricePoint.externalId), eq(catalogPriceKey.field, pricePoint.field)))
    .innerJoin(catalogItem, eq(catalogItem.id, catalogPriceKey.itemId)).orderBy(catalogItem.gameId).all().map(r => r.gameId);
}
export function hasLegacyPoints(db: Db): boolean { return Boolean(db.select({ day: pricePoint.day }).from(pricePoint).limit(1).get()); }
