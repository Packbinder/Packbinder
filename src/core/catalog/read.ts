import { and, eq, like } from 'drizzle-orm';
import type { Db } from '../db/client';
import { gameModules } from '../modules/games';
import { gameSources } from '../modules/sources';
import { getRuntime } from '../runtime';
import { catalogGame, catalogItem, catalogSet } from '../db/schema/catalog';
import { numberKey, resolveCatalogIdSync } from './ids';
import { normalizeSearch } from './records';
function enabled(gameId: string): boolean { return getRuntime().db.select().from(catalogGame).where(and(eq(catalogGame.id, gameId), eq(catalogGame.enabled, true))).get() !== undefined; }
export async function resolveCatalogId(id: string, keyspace: 'item' | 'set' = 'item'): Promise<string | null> {
  return resolveCatalogIdSync(getRuntime().db, id, keyspace);
}
export async function getItem(id: string) {
  const resolved = await resolveCatalogId(id); if (!resolved) return null;
  const row = getRuntime().db.select().from(catalogItem).where(and(eq(catalogItem.id, resolved), eq(catalogItem.status, 'active'))).get();
  return row && enabled(row.gameId) ? row : null;
}
export async function getSet(id: string) {
  const resolved = await resolveCatalogId(id, 'set'); if (!resolved) return null;
  const row = getRuntime().db.select().from(catalogSet).where(eq(catalogSet.id, resolved)).get();
  return row && enabled(row.gameId) ? row : null;
}
export async function findCard(gameId: string, setCode: string, number: string) {
  if (!enabled(gameId)) return null;
  return getRuntime().db.select({ item: catalogItem }).from(catalogItem).innerJoin(catalogSet, eq(catalogItem.setId, catalogSet.id)).where(and(eq(catalogItem.gameId, gameId), eq(catalogSet.code, setCode), eq(catalogItem.kind, 'card'), eq(catalogItem.numberKey, numberKey(number)), eq(catalogItem.status, 'active'))).get()?.item ?? null;
}
export async function listSets(gameId: string) {
  if (!enabled(gameId)) return [];
  return getRuntime().db.select().from(catalogSet).where(eq(catalogSet.gameId, gameId)).orderBy(catalogSet.code).all();
}
export async function searchItems(gameId: string, query: string, opts: { kind?: 'card' | 'sealed'; limit?: number } = {}) {
  if (!enabled(gameId)) return [];
  const limit = Math.min(100, Math.max(1, Math.trunc(opts.limit ?? 20) || 20));
  return getRuntime().db.select().from(catalogItem).where(and(eq(catalogItem.gameId, gameId), eq(catalogItem.status, 'active'), like(catalogItem.nameSearch, `%${normalizeSearch(query)}%`), opts.kind ? eq(catalogItem.kind, opts.kind) : undefined)).orderBy(catalogItem.nameEn, catalogItem.id).limit(limit).all();
}
/** Eingeschaltete Spiele mit Namen aus dem Modul, in der Reihenfolge der Module; gleich für alle Konten (Plan M5, B1). */
export function listEnabledGames(db: Db = getRuntime().db): { id: string; kind: 'full' | 'sealed'; names: { de: string; en: string } }[] {
  const enabled = new Set(db.select({ id: catalogGame.id }).from(catalogGame).where(eq(catalogGame.enabled, true)).all().map(g => g.id));
  return gameModules().filter(g => enabled.has(g.manifest.id)).map(({ manifest }) => ({ id: manifest.id, kind: manifest.kind, names: manifest.names }));
}
/** Pflichthinweise der Quellen eines eingeschalteten Spiels (Spec Riftbound §2.1); ausgeschaltet oder unbekannt: keine. */
export function sourceNotices(gameId: string, db: Db = getRuntime().db): { de: string; en: string }[] {
  const game = gameModules().find(g => g.manifest.id === gameId);
  if (!game || !db.select().from(catalogGame).where(and(eq(catalogGame.id, gameId), eq(catalogGame.enabled, true))).get()) return [];
  return gameSources(game.manifest).flatMap(s => s.notice ? [s.notice] : []);
}
