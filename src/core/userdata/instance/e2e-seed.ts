import { and, asc, eq, inArray } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { user } from '../../db/schema/auth';
import { catalogGame, catalogItem, catalogPriceKey, catalogSet, catalogSetAlias } from '../../db/schema/catalog';
import { collectionSnapshot } from '../../db/schema/pricing';
import { accountState, collectionEntry } from '../../db/schema/collection';
import { priceFetch } from '../../db/schema/pricing';

// E2E-Testdaten (Plan M5, A4): nur beim Start mit E2E_SEED=1 (instrumentation.ts), für die Spiele aus E2E_SEED_GAMES.
// Synthetische Zahlen, keine echten Preise. Posten, Ordner, eigene Produkte und Tagesstände kommen über einen Export
// (tests/helpers/e2e-data.ts), nicht von hier; Preise schreibt src/core/pricing/e2e-prices.ts.

/** Schaltet die genannten Spiele ein, soweit es sie gibt; der Paketlauf liest danach ihren Katalog. */
export function enableE2EGames(tx: Db, games: string[]): string[] {
  const known = games.length ? tx.select({ id: catalogGame.id }).from(catalogGame).where(inArray(catalogGame.id, games)).all().map(g => g.id) : [];
  if (known.length) tx.update(catalogGame).set({ enabled: true, updatedAt: new Date().toISOString() }).where(inArray(catalogGame.id, known)).run();
  return known;
}

/** Preis-Schlüssel aktiver Objekte der Spiele, sortiert (nur E2E-Vorbereitung, `src/core/pricing/e2e-prices.ts`). */
export function e2ePriceKeys(tx: Db, games: string[]): { gameId: string; source: string; externalId: string; field: string }[] {
  // Alle Währungen (EUR und USD); TCGCSV bleibt aus, bis ein Test es einschaltet (Plan Preise T4.7a).
  return games.length ? tx.selectDistinct({ gameId: catalogItem.gameId, source: catalogPriceKey.source, externalId: catalogPriceKey.externalId, field: catalogPriceKey.field })
    .from(catalogPriceKey).innerJoin(catalogItem, eq(catalogItem.id, catalogPriceKey.itemId))
    .where(and(inArray(catalogItem.gameId, games), eq(catalogItem.status, 'active'))).orderBy(catalogItem.gameId, catalogPriceKey.source, catalogPriceKey.externalId, catalogPriceKey.field).all() : [];
}

/** Abruf eines E2E-Tages für Protokoll und Anzeige in `price_fetch` (nur E2E-Vorbereitung). */
export function recordE2EFetch(tx: Db, row: { source: string; gameId: string; day: string; attemptedAt: string; status: 'ok' | 'off' }): void {
  tx.insert(priceFetch).values(row).onConflictDoUpdate({ target: [priceFetch.source, priceFetch.gameId, priceFetch.day], set: { attemptedAt: row.attemptedAt, status: row.status } }).run();
}

/** Konto nach E-Mail (nur E2E-Vorbereitung). */
export function e2eAccountByEmail(tx: Db, email: string): { id: string; role: 'admin' | 'user' } | null {
  const row = tx.select({ id: user.id, role: user.role }).from(user).where(eq(user.email, email)).get();
  return row ? { id: row.id, role: row.role === 'admin' ? 'admin' : 'user' } : null;
}

/** Erstes Admin-Konto (nur E2E-Vorbereitung). */
export function e2eAdminAccount(tx: Db): { id: string; role: 'admin' } | null {
  const row = tx.select({ id: user.id }).from(user).where(eq(user.role, 'admin')).orderBy(asc(user.createdAt), asc(user.id)).get();
  return row ? { id: row.id, role: 'admin' } : null;
}

/** Datiert ein Konto zurück, damit es nach der Bestätigungsregel alt genug ist (nur E2E-Vorbereitung). */
export function backdateE2EAccount(tx: Db, userId: string, createdAt: Date): void {
  tx.update(user).set({ createdAt }).where(eq(user.id, userId)).run();
}

/**
 * Nur E2E: Nach dem Wiederherstellen des Testexports (POST /api/restore) gilt der Besitz der Posten des Admin-Kontos ab ihrer
 * Anlage in den Testdaten, damit der Preisverlauf über die geseedeten Abruftage reicht. Im Betrieb setzt das Wiederherstellen
 * den Besitzbeginn auf seinen Zeitpunkt (Spec Preise §2). `true`, sobald das Konto wiederhergestellt ist (danach nie wieder).
 */
export function backdateE2ERestoredOwnership(tx: Db, userId: string): boolean {
  if (!tx.select().from(accountState).where(eq(accountState.userId, userId)).get()?.restoredExportId) return false;
  for (const entry of tx.select({ id: collectionEntry.id, createdAt: collectionEntry.createdAt }).from(collectionEntry).where(eq(collectionEntry.userId, userId)).all())
    tx.update(collectionEntry).set({ ownedSince: entry.createdAt }).where(eq(collectionEntry.id, entry.id)).run();
  return true;
}

/** Besitz aktiver Posten eines Kontos ab `since` (Konto für den Abschlag, Spec Abschlag §5): Marktwert schon vor dem nächsten Abruf. */
export function backdateE2EOwnership(tx: Db, userId: string, since: string): void {
  tx.update(collectionEntry).set({ ownedSince: since }).where(and(eq(collectionEntry.userId, userId), eq(collectionEntry.status, 'active'))).run();
}

/** Aktives Objekt mit genau diesem englischen Namen (nur E2E-Vorbereitung). */
export function e2eItemByName(tx: Db, name: string): { id: string } | null {
  return tx.select({ id: catalogItem.id }).from(catalogItem).where(and(eq(catalogItem.nameEn, name), eq(catalogItem.status, 'active'))).get() ?? null;
}

/** Erste aktive Karte der Spiele (für synthetische Posten des zweiten Kontos). */
export function e2eCard(tx: Db, games: string[]): { id: string; variants: string[]; languages: string[] | null; gameId: string } | null {
  if (!games.length) return null;
  const row = tx.select().from(catalogItem).where(and(inArray(catalogItem.gameId, games), eq(catalogItem.kind, 'card'), eq(catalogItem.status, 'active'))).orderBy(asc(catalogItem.id)).get();
  return row ? { id: row.id, variants: row.variants ?? [], languages: row.languages, gameId: row.gameId } : null;
}

/** Frühere Set-ID als Alias auf das synthetische Set „sample“ (Katalog-Ansicht: Alias-Adresse leitet um); idempotent. */
export const E2E_SET_ALIAS = 'l_01K80000000000000000000E2E';
export function seedE2ESetAlias(tx: Db): boolean {
  const set = tx.select({ id: catalogSet.id }).from(catalogSet).where(and(eq(catalogSet.gameId, 'demo-game'), eq(catalogSet.code, 'sample'))).get();
  if (!set) return false;
  tx.insert(catalogSetAlias).values({ oldId: E2E_SET_ALIAS, newId: set.id, reason: 'E2E', createdAt: new Date().toISOString() }).onConflictDoNothing().run();
  return true;
}
/** Zwei Sets ohne Karten für den Kalender (Spec Kalender §6): relativ zum Tag des Seeds, weil der Server seine echte Uhr nutzt. */
export function seedE2ECalendar(tx: Db, gameId: string, today: string): void {
  const day = (offset: number) => new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
  for (const [id, code, name, releaseDate] of [['l_01K8000000000000000000CA01', 'e2e-soon', 'Kalender Demnächst', day(20)], ['l_01K8000000000000000000CA02', 'e2e-recent', 'Kalender Zuletzt', day(-10)]] as const) {
    tx.insert(catalogSet).values({ id, gameId, code, slug: code, nameEn: name, nameDe: name, releaseDate, createdAt: 'now', updatedAt: 'now' }).onConflictDoNothing().run();
  }
}
/** Tagesstände für den Rückblick: letzter abgeschlossener Monat 10 € und 30 € (Mittel 20 €), Monat davor 10 €. Monate relativ zum Tag des Seeds. */
export function seedE2EReviewSnapshots(tx: Db, userId: string, gameId: string, today: string): void {
  const first = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
  const month = (back: number) => new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() - back, 1)).toISOString().slice(0, 7);
  for (const [day, minor] of [[`${month(1)}-05`, 1000], [`${month(1)}-06`, 3000], [`${month(2)}-05`, 1000]] as const) {
    tx.insert(collectionSnapshot).values({ userId, day, gameId, kind: 'sealed', pieces: 1, piecesWithoutValue: 0, costMinor: 500, costPieces: 1, purchaseFallbackMinor: minor, sources: {}, priceDay: null, recordedAt: `${day}T22:53:00.000Z`, origin: 'job', timezone: 'UTC', hint: [] }).run();
  }
}

/** Bestätigt ausschließlich die synthetischen E2E-Konten nach der Anlage. */
export function confirmE2EAccounts(tx: Db): void { tx.update(user).set({ emailVerified: true }).run(); }
