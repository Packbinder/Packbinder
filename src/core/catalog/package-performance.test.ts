import { registerIdentityScenario } from '../../../tests/helpers/catalog-register-identity';
import { expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { createHash } from 'node:crypto';
import expected from '../../../tests/fixtures/catalog-register-equivalence.json';
import { catalogGame, catalogItem, catalogSourceKey, catalogCandidate } from '../db/schema/catalog';
import { catalogDb } from '../../../tests/helpers/catalog';
import { packageRows } from '../../../tests/helpers/catalog-package';
import { applyPackageMappings } from './package-import';
import { applyCatalogRegister, emptyCatalogData } from './catalog-data';
const tmp = useTmpDir(); const cleanup = useCleanup();
test('instance batch reuses prepared statements instead of compiling each row', async () => {
  const db = await catalogDb(tmp(), cleanup); const prepare = vi.spyOn(db.$client, 'prepare');
  const [set, card] = packageRows();
  applyPackageMappings(db, { gameId: 'demo-game', version: 'test', revocations: [], entries: [set, ...Array.from({ length: 99 }, (_, n) => ({ ...card, id: `01K8${String(n + 10).padStart(22, '0')}`, numberKey: String(n), keys: [{ source: 'demo-source', externalId: `card-${n}`, status: 'active' as const }] }))] });
  expect(prepare.mock.calls.length).toBeLessThan(45);
});
test('builder reconciles the full register in one transaction per game', async () => {
  const db = await catalogDb(tmp(), cleanup); const data = emptyCatalogData();
  for (let n = 0; n < 250; n++) {
    const id = `01K8${String(n + 10).padStart(22, '0')}`;
    data.registry.push({ id, game: 'demo-game', kind: 'sealed', createdAt: 'now' });
    data.mappings.push({ id, game: 'demo-game', keyspace: 'item', source: 'demo-source', externalId: String(n), status: 'active', since: '20261020.1' });
  }
  const transaction = vi.spyOn(db.$client, 'transaction');
  await applyCatalogRegister(db, data);
  expect(transaction).toHaveBeenCalledTimes(1);
});

// Spalten aus Bilder B1 fehlen im historischen Stand; ihre Ausgangswerte zählen nicht.
const newInBilder = ([key, value]: [string, unknown]) => !(key === 'image_ref' && value === null) && !(key === 'details_version' && value === 0);
const registeredId = (n: number) => `01K8${String(n).padStart(22, '0')}`;
test.each(Object.keys(expected.scenarios))('register %s has the same table hashes as 35d00e1, including aliases and candidates', async scenario => {
  const db = await catalogDb(tmp(), cleanup);
  db.update(catalogGame).set({ kind: 'sealed', updatedAt: 'fixed' }).run();
  const data = emptyCatalogData();
  for (let n = 1; n <= 3; n++) {
    const localId = `l_${registeredId(n + 1000000)}`;
    db.insert(catalogItem).values({ id: localId, gameId: 'demo-game', kind: 'sealed', slug: `products/${n}`, nameEn: 'Synthetic', nameSearch: 'synthetic', fieldOrigin: {}, createdAt: 'fixed', updatedAt: 'fixed' }).run();
    db.insert(catalogSourceKey).values({ itemId: localId, source: 'demo-source', externalId: `key-${n}` }).run();
    data.registry.push({ id: registeredId(n), game: 'demo-game', kind: 'sealed', createdAt: 'fixed' });
    data.mappings.push({ id: registeredId(n), game: 'demo-game', keyspace: 'item', source: 'demo-source', externalId: `key-${n}`, status: 'active', since: '20261020.1' });
  }
  await applyCatalogRegister(db, data);
  db.insert(catalogCandidate).values({ id: 'candidate', gameId: 'demo-game', kind: 'sealed', record: { type: 'synthetic' }, recordHash: 'hash', reason: 'fixture', createdAt: 'fixed', itemId: registeredId(1) }).run();
  if (scenario === 'removed') data.mappings.splice(0, 1);
  if (scenario === 'rights-withdrawn') data.mappings = [];
  if (scenario === 'revoked' || scenario === 'changed-id') {
    data.revocations.push({ game: 'demo-game', keyspace: 'item', source: 'demo-source', externalId: 'key-1', wrongId: registeredId(1), reason: 'fixture', since: '20261021.1' }); data.mappings.splice(0, 1);
    if (scenario === 'changed-id') {
      data.registry.push({ id: registeredId(4), game: 'demo-game', kind: 'sealed', createdAt: 'fixed' });
      data.mappings.push({ id: registeredId(4), game: 'demo-game', keyspace: 'item', source: 'demo-source', externalId: 'key-1', status: 'active', since: '20261021.1' });
    }
  }
  if (scenario === 'new-local') {
    data.registry.push({ id: registeredId(4), game: 'demo-game', kind: 'sealed', createdAt: 'fixed' });
    data.mappings.push({ id: registeredId(4), game: 'demo-game', keyspace: 'item', source: 'demo-source', externalId: 'key-4', status: 'active', since: '20261021.1' });
    db.insert(catalogItem).values({ id: `l_${registeredId(1000004)}`, gameId: 'demo-game', kind: 'sealed', slug: 'products/4', nameEn: 'New local', nameSearch: 'new local', fieldOrigin: {}, createdAt: 'fixed', updatedAt: 'fixed' }).run();
    db.insert(catalogSourceKey).values({ itemId: `l_${registeredId(1000004)}`, source: 'demo-source', externalId: 'key-4' }).run();
  }
  await applyCatalogRegister(db, data);
  const hashes: Record<string, unknown> = {};
  for (const { name } of db.$client.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'catalog_%' ORDER BY name").all() as { name: string }[]) {
    if (['catalog_confirmation', 'catalog_link', 'catalog_shared_photo', 'catalog_correction', 'catalog_correction_proposal'].includes(name)) continue; // New in M4a, Bilder B7 or Katalog korrigieren, absent in the historical baseline.
    const rows = (db.$client.prepare(`SELECT * FROM ${name}`).all() as Record<string, unknown>[]).map(row => JSON.stringify(Object.fromEntries(Object.entries(row).filter(newInBilder).map(([key, value]) => [key, ['created_at', 'updated_at', 'started_at', 'finished_at', 'first_seen', 'last_seen', 'resolved_at'].includes(key) && value !== null ? '<timestamp>' : value])))).sort();
    hashes[name] = { count: rows.length, hash: createHash('sha256').update(rows.join('\n')).digest('hex') };
  }
  expect(hashes).toEqual(expected.scenarios[scenario as keyof typeof expected.scenarios]);
  expect(db.$client.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'builder_%'").all()).toEqual([]);
});

test('set aliases, former mappings and card identity have the same hashes as 35d00e1', async () => {
  const db = await catalogDb(tmp(), cleanup);
  const { setId, cardId, localSet } = await registerIdentityScenario(db, applyCatalogRegister, applyPackageMappings);
  expect(db.$client.prepare('SELECT set_id, number_key FROM catalog_item WHERE id=?').get(cardId)).toEqual({ set_id: setId, number_key: '1' });
  expect(db.$client.prepare('SELECT new_id FROM catalog_set_alias WHERE old_id=?').get(localSet)).toEqual({ new_id: setId });
  expect(db.$client.prepare("SELECT count(*) AS count FROM catalog_package_key WHERE status='former'").get()).toEqual({ count: 2 });
  expect(db.$client.prepare('SELECT reason FROM catalog_package_conflict').all()).toEqual([{ reason: 'Identitätskollision' }]);
  const hashes: Record<string, unknown> = {};
  for (const { name } of db.$client.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'catalog_%' ORDER BY name").all() as { name: string }[]) {
    if (['catalog_confirmation', 'catalog_link', 'catalog_shared_photo', 'catalog_correction', 'catalog_correction_proposal'].includes(name)) continue;
    const rows = (db.$client.prepare(`SELECT * FROM ${name}`).all() as Record<string, unknown>[]).map(row => JSON.stringify(Object.fromEntries(Object.entries(row).filter(newInBilder).map(([key, value]) => [key, ['created_at', 'updated_at', 'started_at', 'finished_at', 'first_seen', 'last_seen', 'resolved_at'].includes(key) && value !== null ? '<timestamp>' : value])))).sort();
    hashes[name] = { count: rows.length, hash: createHash('sha256').update(rows.join('\n')).digest('hex') };
  }
  expect(hashes).toEqual(expected.setCardFormer);
});
