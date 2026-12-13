import type { Db } from '../../src/core/db/client';
import { catalogSet, catalogSetKey, catalogSetAlias, catalogSetImport, catalogItem, catalogSourceKey, catalogCandidate } from '../../src/core/db/schema/catalog';
import { emptyCatalogData, type applyCatalogRegister } from '../../src/core/catalog/catalog-data';
import type { applyPackageMappings } from '../../src/core/catalog/package-import';
import { packageRows } from './catalog-package';
// Shared by the golden-baseline recorder and its regression test.
export async function registerIdentityScenario(db: Db, register: typeof applyCatalogRegister, mappings: typeof applyPackageMappings) {
  const id = (n: number) => `01K8${String(n).padStart(22, '0')}`;
  const setId = id(50); const cardId = id(51); const localSet = `l_${id(1000050)}`; const localCard = `l_${id(1000051)}`;
  db.insert(catalogSet).values({ id: localSet, gameId: 'demo-game', code: 'SYN', slug: 'demo-game/SYN', nameEn: 'Synthetic set', fieldOrigin: {}, createdAt: 'fixed', updatedAt: 'fixed' }).run();
  db.insert(catalogSetKey).values({ setId: localSet, source: 'demo-source', externalId: 'set-active' }).run();
  db.insert(catalogSetAlias).values({ oldId: `l_${id(1000049)}`, newId: localSet, reason: 'fixture', createdAt: 'fixed' }).run();
  db.insert(catalogSetImport).values({ setId: localSet, status: 'partial' }).run();
  db.insert(catalogItem).values({ id: localCard, gameId: 'demo-game', kind: 'card', setId: localSet, numberKey: '1', slug: 'demo-game/SYN/1', nameEn: 'Synthetic card', nameSearch: 'synthetic card', variants: ['plain'], fieldOrigin: {}, createdAt: 'fixed', updatedAt: 'fixed' }).run();
  db.insert(catalogSourceKey).values({ itemId: localCard, source: 'demo-source', externalId: 'card-active' }).run();
  db.insert(catalogCandidate).values({ id: 'identity-candidate', gameId: 'demo-game', kind: 'card', record: { type: 'synthetic' }, recordHash: 'hash', reason: 'fixture', createdAt: 'fixed', itemId: localCard }).run();
  const data = emptyCatalogData();
  data.registry.push({ id: setId, game: 'demo-game', kind: 'set', createdAt: 'fixed' }, { id: cardId, game: 'demo-game', kind: 'card', createdAt: 'fixed' });
  for (const [packageId, keyspace, prefix] of [[setId, 'set', 'set'], [cardId, 'item', 'card']] as const) {
    for (const status of ['active', 'former'] as const) data.mappings.push({ id: packageId, game: 'demo-game', keyspace, source: 'demo-source', externalId: `${prefix}-${status}`, status, since: '20261020.1' });
  }
  await register(db, data); await register(db, data);
  // An unowned new package ID with the same set/number must remain an identity conflict.
  mappings(db, { gameId: 'demo-game', version: '20261021.1', revocations: [], entries: [{ ...packageRows()[1], id: id(52), setId, numberKey: '1', keys: [{ source: 'demo-source', externalId: 'new-card', status: 'active' }] }] });
  return { setId, cardId, localSet };
}
