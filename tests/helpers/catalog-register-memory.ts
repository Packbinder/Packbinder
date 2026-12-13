// Synthetic builder generation: no network, accounts or customer data.
import { mkdir, symlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { openDatabase, closeDatabase } from '../../src/core/db/client';
import { runMigrations } from '../../src/core/db/migrate';
import { emptyCatalogData, writeCatalogData, type CatalogData } from '../../src/core/catalog/catalog-data';

export async function registerMemoryFixture(root: string, cards = 135_000, opts: { aliases?: boolean } = {}) {
  const dataDir = join(root, 'data'); const workDir = join(root, 'work'); const outDir = join(root, 'out');
  const generation = join(workDir, 'gen-1'); await mkdir(generation, { recursive: true });
  await mkdir(join(dataDir, 'registry'), { recursive: true });
  const db = await openDatabase(generation); const data: CatalogData = { ...emptyCatalogData(), aliases: [] };
  const timestamp = '2026-10-21T12:00:00.000Z'; const id = (n: number) => `01K8${String(n).padStart(22, '0')}`;
  try {
    await runMigrations(db, { migrationsDir: resolve('drizzle') });
    const game = db.$client.prepare("INSERT INTO catalog_game (id,kind,enabled,updated_at) VALUES (?,'full',1,?)");
    const set = db.$client.prepare("INSERT INTO catalog_set (id,game_id,code,slug,name_en,field_origin,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)");
    const item = db.$client.prepare("INSERT INTO catalog_item (id,game_id,kind,set_id,number,number_key,name_en,slug,name_search,variants,languages,field_origin,created_at,updated_at) VALUES (?,?,'card',?,?,?,?,?,?,?,?,?,?,?)");
    const key = db.$client.prepare("INSERT INTO catalog_source_key (item_id,source,external_id) VALUES (?,?,?)");
    const price = db.$client.prepare("INSERT INTO catalog_price_key (item_id,variant,source,external_id,field) VALUES (?,?,?,?,'trend')");
    const setKey = db.$client.prepare("INSERT INTO catalog_set_key (set_id,source,external_id) VALUES (?,?,?)");
    const addMapping = (n: number, game: string, kind: 'set' | 'card', source: string, externalId: string) => {
      data.mappings.push({ id: id(n), game, keyspace: kind === 'set' ? 'set' : 'item', source, externalId, status: 'active', since: '20261021.1' });
    };
    db.$client.transaction(() => {
      for (const gameId of ['magic', 'demo-game']) {
        const source = gameId === 'magic' ? 'mtgjson' : 'demo-source'; const setN = gameId === 'magic' ? 0 : 1;
        game.run(gameId, timestamp); const origins = JSON.stringify({ code: source, nameEn: source });
        set.run(id(setN), gameId, 'SYN', `${gameId}/SYN`, 'Synthetic set', origins, timestamp, timestamp);
        setKey.run(id(setN), source, 'SYN');
        data.registry.push({ id: id(setN), game: gameId, kind: 'set', createdAt: timestamp }); addMapping(setN, gameId, 'set', source, 'SYN');
      }
      for (let n = 0; n < cards; n++) {
        const magic = n < Math.floor(cards * 2 / 3); const gameId = magic ? 'magic' : 'demo-game'; const source = magic ? 'mtgjson' : 'demo-source';
        const variant = magic ? 'nonfoil' : 'plain'; const k = n + 2; const externalId = `synthetic-${n}`;
        item.run(id(k), gameId, id(magic ? 0 : 1), String(n), String(n), `Synthetic card ${n}`, `${gameId}/SYN/${n}`, `synthetic card ${n}`,
          JSON.stringify([variant]), '["en"]', JSON.stringify({ nameEn: source, number: source, variants: source, setKey: 'packbinder', priceKeys: 'packbinder' }), timestamp, timestamp);
        data.registry.push({ id: id(k), game: gameId, kind: 'card', createdAt: timestamp });
        key.run(id(k), source, externalId); addMapping(k, gameId, 'card', source, externalId);
        key.run(id(k), 'cardmarket', String(n * 2 + 1)); addMapping(k, gameId, 'card', 'cardmarket', String(n * 2 + 1));
        price.run(id(k), variant, 'cardmarket', String(n * 2 + 1));
        if (magic) { key.run(id(k), 'cardmarket', String(n * 2 + 2)); addMapping(k, gameId, 'card', 'cardmarket', String(n * 2 + 2)); price.run(id(k), 'foil', 'cardmarket', String(n * 2 + 2)); }
      }
    })();
  } finally { await closeDatabase(db); }
  if (opts.aliases) {
    const oldId = id(cards + 1); const newId = id(cards);
    data.aliases.push({ game: 'demo-game', oldId, newId, reason: 'Synthetic memory alias', createdAt: timestamp });
    for (const mapping of data.mappings) if (mapping.id === oldId) mapping.id = newId;
  }
  await writeCatalogData(dataDir, data); await symlink('gen-1', join(workDir, 'current'));
  return { dataDir, workDir, outDir, cards, mappings: data.mappings.length, aliases: data.aliases.length };
}
