import { eq } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { instanceMeta } from '../../db/schema/meta';
import { runInTransaction } from '../../db/tx';

// Marker des Umzugs in der Hauptdatei (Spec Preise §4.5), je in eigener kleiner Transaktion gesetzt.
const gameKey = (gameId: string) => `prices:migrated:${gameId}`;
const GLOBAL = 'prices_migrated_at';
const BLOCKED = 'prices:migration:blocked';
export type MigrationBlocked = { gameId: string; neededBytes: number; freeBytes: number; at: string };

function get(db: Db, key: string): string | undefined { return db.select().from(instanceMeta).where(eq(instanceMeta.key, key)).get()?.value; }
function set(db: Db, key: string, value: string) {
  runInTransaction(db, tx => { tx.insert(instanceMeta).values({ key, value }).onConflictDoUpdate({ target: instanceMeta.key, set: { value } }).run(); });
}
export function globalPricesMigrated(db: Db): boolean { return get(db, GLOBAL) !== undefined; }
export function gamePricesMarked(db: Db, gameId: string): boolean { return get(db, gameKey(gameId)) !== undefined; }
/** Liest und schreibt dieses Spiel über seine Preisdatei; sonst gilt der Altadapter (`price_point`). */
export function pricesMigrated(db: Db, gameId: string): boolean { return globalPricesMigrated(db) || gamePricesMarked(db, gameId); }
export function markGameMigrated(db: Db, gameId: string, at: Date): void { set(db, gameKey(gameId), at.toISOString()); }
export function markGlobalMigrated(db: Db, at: Date): void { set(db, GLOBAL, at.toISOString()); }

/** Hinweis für die Verwaltung: Umzug wartet auf Platz, `price_point` bleibt so lange in Betrieb. */
export function migrationBlocked(db: Db): MigrationBlocked | null {
  const value = get(db, BLOCKED); if (!value) return null;
  try { return JSON.parse(value) as MigrationBlocked; } catch { return null; }
}
export function setMigrationBlocked(db: Db, blocked: MigrationBlocked | null): void {
  if (blocked) set(db, BLOCKED, JSON.stringify(blocked));
  else if (get(db, BLOCKED) !== undefined) runInTransaction(db, tx => { tx.delete(instanceMeta).where(eq(instanceMeta.key, BLOCKED)).run(); });
}
