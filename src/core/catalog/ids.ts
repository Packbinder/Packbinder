import { monotonicFactory } from 'ulidx';
const ulid = monotonicFactory();
export function newLocalId(): string { return `l_${ulid()}`; }
export function isLocalId(id: string): boolean { return /^l_[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(id); }
export function numberKey(n: string): string { return n.trim().toUpperCase(); }

import { and, eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { catalogAlias, catalogItem, catalogSetAlias, catalogSet, catalogPackageKey, catalogPackageRevocation } from '../db/schema/catalog';
import type { SourceKey } from './records';
export function resolveCatalogIdSync(tx: Db, id: string, keyspace: 'item' | 'set' = 'item'): string | null {
  const aliases = keyspace === 'set' ? catalogSetAlias : catalogAlias;
  const table = keyspace === 'set' ? catalogSet : catalogItem; const seen = new Set<string>();
  for (let hops = 0; hops <= 5; hops++) {
    if (seen.has(id)) return null; seen.add(id);
    const next = tx.select().from(aliases).where(eq(aliases.oldId, id)).get();
    if (!next) return tx.select({ id: table.id }).from(table).where(eq(table.id, id)).get()?.id ?? null;
    id = next.newId;
  }
  return null;
}
export function packageIdsForKeys(db: Db, keyspace: 'set' | 'item', gameId: string, keys: SourceKey[]): Set<string> {
  const ids = new Set<string>();
  for (const key of keys) {
    const mapping = db.select().from(catalogPackageKey).where(and(eq(catalogPackageKey.keyspace, keyspace), eq(catalogPackageKey.gameId, gameId), eq(catalogPackageKey.source, key.source), eq(catalogPackageKey.externalId, key.externalId))).get();
    if (!mapping || !['active', 'former'].includes(mapping.status)) continue;
    const revoked = db.select().from(catalogPackageRevocation).where(and(eq(catalogPackageRevocation.keyspace, keyspace), eq(catalogPackageRevocation.gameId, gameId), eq(catalogPackageRevocation.source, key.source), eq(catalogPackageRevocation.externalId, key.externalId), eq(catalogPackageRevocation.wrongId, mapping.packageId))).get();
    if (!revoked) ids.add(resolveCatalogIdSync(db, mapping.packageId, keyspace) ?? mapping.packageId);
  }
  return ids;
}
