import { resolve } from 'node:path';
import { openDatabase, closeDatabase } from '../../src/core/db/client';
import { runMigrations } from '../../src/core/db/migrate';
import { catalogGame } from '../../src/core/db/schema/catalog';
import { fullModule } from '../contract/fixtures/ok-full';
import { catalogRecordSchema, type CardRecord, type CatalogRecord } from '../../src/core/catalog/records';
import fixture from '../contract/fixtures/ok-full/records.json';
export const moduleFixture = fullModule;
export const setRecord = catalogRecordSchema.parse(fixture[0]);
export function card(patch: Partial<CardRecord> = {}): CardRecord { return { ...catalogRecordSchema.parse(fixture[1]) as CardRecord, ...patch }; }
export async function catalogDb(dir: string, cleanup: (fn: () => unknown) => void) {
  const db = await openDatabase(dir); cleanup(() => closeDatabase(db)); await runMigrations(db, { migrationsDir: resolve('drizzle') });
  db.insert(catalogGame).values({ id: fullModule.manifest.id, kind: 'full', enabled: true, updatedAt: 'now' }).run(); return db;
}
export function numbered(n: number): CatalogRecord { return card({ number: String(n), sourceKeys: [{ source: 'demo-source', externalId: `card-${n}` }], priceKeys: [] }); }
