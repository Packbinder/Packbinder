import { resolve } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, expect, test, vi } from 'vitest';
import { catalogDb } from '../../../tests/helpers/catalog';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { startRuntime, stopRuntime } from '../runtime';
import type { Db } from './client';
import { catalogItem, catalogPriceKey, catalogSet } from './schema/catalog';
import { runInTransaction } from './tx';
import { optimizeDatabase } from './optimize';

const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.restoreAllMocks());
const statOf = (db: Db, table: string) => db.$client.prepare(`SELECT 1 FROM sqlite_master WHERE name = 'sqlite_stat1'`).get()
  ? db.$client.prepare('SELECT idx, stat FROM sqlite_stat1 WHERE tbl = ?').all(table) : [];
// Karten mit je einem Preisschlüssel; der Start prüft die Fremdschlüssel (`foreign_key_check`), also mit echten Katalogobjekten.
function fillPriceKeys(db: Db, n: number) {
  const at = new Date().toISOString();
  runInTransaction(db, tx => {
    tx.insert(catalogSet).values({ id: 'set', gameId: 'demo-game', code: 'S', slug: 'demo-game/S', nameEn: 'Synthetic Set', createdAt: at, updatedAt: at }).run();
    for (let start = 0; start < n; start += 400) {
      const cards = Array.from({ length: Math.min(400, n - start) }, (_, i) => ({ id: `item-${start + i}`, gameId: 'demo-game', kind: 'card' as const, setId: 'set', number: String(start + i),
        numberKey: String(start + i), slug: `demo-game/${start + i}`, nameEn: `Synthetic ${start + i}`, nameSearch: `synthetic ${start + i}`, variants: ['plain'], fieldOrigin: {}, createdAt: at, updatedAt: at }));
      tx.insert(catalogItem).values(cards).run();
      tx.insert(catalogPriceKey).values(cards.map(c => ({ itemId: c.id, variant: 'plain', source: 'cardmarket', externalId: c.id, field: 'trend' }))).run();
    }
  });
}

test('optimize writes statistics for catalog_price_key on a fresh connection', async () => {
  const db = await catalogDb(tmp(), cleanup); fillPriceKeys(db, 2000);
  expect(statOf(db, 'catalog_price_key')).toEqual([]);
  optimizeDatabase(db);
  expect(statOf(db, 'catalog_price_key').map(r => (r as { idx: string }).idx).sort()).toEqual(['catalog_price_key_lookup', 'sqlite_autoindex_catalog_price_key_1']);
});
test('a failing optimize only logs', async () => {
  const db = await catalogDb(tmp(), cleanup);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(db.$client, 'pragma').mockImplementation(() => { throw Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' }); });
  expect(() => optimizeDatabase(db)).not.toThrow();
  expect(warn).toHaveBeenCalledWith('Packbinder: Statistik der Datenbank nicht aktualisiert (SQLITE_BUSY)');
});
test('start analyzes the database after the migrations and still starts when optimize fails', async () => {
  const dir = tmp();
  const db = await catalogDb(dir, cleanup); fillPriceKeys(db, 2000); db.$client.close();
  cleanup(stopRuntime);
  const runtime = await startRuntime({ DATA_DIR: dir, MIGRATIONS_DIR: resolve('drizzle') });
  expect(statOf(runtime.db, 'catalog_price_key')).toHaveLength(2);
  await stopRuntime();

  const other = tmp(); const pragma = Database.prototype.pragma;
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(Database.prototype, 'pragma').mockImplementation(function (this: Database.Database, source: string, options?: Database.PragmaOptions) {
    if (/^optimize\b/.test(source)) throw Object.assign(new Error('disk I/O error'), { code: 'SQLITE_IOERR' });
    return pragma.call(this, source, options);
  });
  await expect(startRuntime({ DATA_DIR: other, MIGRATIONS_DIR: resolve('drizzle') })).resolves.toBeDefined();
  expect(warn).toHaveBeenCalledWith('Packbinder: Statistik der Datenbank nicht aktualisiert (SQLITE_IOERR)');
});
