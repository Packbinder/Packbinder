import { eq } from 'drizzle-orm';
import { vi } from 'vitest';
import type { UserContext } from '../../src/core/auth/types';
import { applyBatch, createApplyRun } from '../../src/core/catalog/apply';
import type { CatalogRecord } from '../../src/core/catalog/records';
import { user } from '../../src/core/db/schema/auth';
import { catalogAlias, catalogGame, catalogItem, catalogSet } from '../../src/core/db/schema/catalog';
import { collectionEntry } from '../../src/core/db/schema/collection';
import { card, catalogDb, moduleFixture, setRecord } from './catalog';

// Synthetischer Katalog für die Katalog-Ansicht: Set „demo-set“ mit 120 Karten (eine stillgelegt), ein Alias-Quellobjekt,
// ein neueres, unvollständig geladenes Set mit zwei Karten und drei Sealed-Produkte (eines ohne Datum). Keine echten Daten.
export const BIG = 120;
const newSet: CatalogRecord = { type: 'set', code: 'NEW', nameEn: 'Newer Set', nameDe: 'Neueres Set', releaseDate: '2022-03-04', keys: [{ source: 'demo-source', externalId: 'set-new' }], origin: { nameEn: 'demo-source', nameDe: 'demo-source', code: 'demo-source', keys: 'demo-source' } };
const sealed = (n: number, releaseDate?: string): CatalogRecord => ({ type: 'sealed', nameEn: `Synthetic Box ${n}`, keys: [{ source: 'cardmarket', externalId: `box-${n}` }], category: { source: 'cardmarket', value: n === 3 ? 'Booster' : 'Box' },
  priceKeys: [], languages: ['en'], ...(releaseDate ? { releaseDate } : {}), origin: { nameEn: 'cardmarket', keys: 'cardmarket', category: 'packbinder', ...(releaseDate ? { releaseDate: 'cardmarket' } : {}) } });

export async function browseDb(dir: string, cleanup: (fn: () => unknown) => void) {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const db = await catalogDb(dir, cleanup);
  const now = new Date('2026-09-01T12:00:00Z');
  db.insert(user).values(['a', 'b'].map(id => ({ id, email: `${id}@example.test`, name: `Synthetic ${id}`, role: id === 'a' ? 'admin' : 'user', country: 'DE', createdAt: now, updatedAt: now }))).run();
  const cards = Array.from({ length: BIG }, (_, i) => card({ number: String(i + 1), nameEn: `Synthetic ${String.fromCharCode(65 + (i % 26))} ${i + 1}`, nameDe: i % 2 ? `Synthetisch ${i + 1}` : undefined,
    sourceKeys: [{ source: 'demo-source', externalId: `card-${i + 1}` }], priceKeys: [] }));
  const fresh = [1, 2].map(n => card({ number: `N${n}`, setKey: { source: 'demo-source', externalId: 'set-new' }, sourceKeys: [{ source: 'demo-source', externalId: `new-${n}` }], priceKeys: [] }));
  applyBatch(db, createApplyRun(moduleFixture, { now }), [setRecord, ...cards, { type: 'set-complete', setKey: { source: 'demo-source', externalId: 'set' } }, newSet, ...fresh,
    sealed(1, '2021-01-01'), sealed(2), sealed(3, '2023-01-01')]);
  const set = db.select().from(catalogSet).where(eq(catalogSet.code, 'demo-set')).get()!;
  const newer = db.select().from(catalogSet).where(eq(catalogSet.code, 'NEW')).get()!;
  const items = db.select().from(catalogItem).where(eq(catalogItem.setId, set.id)).all();
  const byNumber = (n: number) => items.find(i => i.number === String(n))!;
  db.update(catalogItem).set({ status: 'retired' }).where(eq(catalogItem.id, byNumber(BIG).id)).run();
  const target = byNumber(1);
  db.insert(catalogItem).values({ ...target, id: 'alias-source', number: '999', numberKey: '999', slug: 'demo-game/demo-set/999' }).run();
  db.insert(catalogAlias).values({ oldId: 'alias-source', newId: target.id, reason: 'synthetic', createdAt: 'now' }).run();
  const products = db.select().from(catalogItem).where(eq(catalogItem.kind, 'sealed')).all();
  const ctx = (id: string): UserContext => ({ userId: id, role: id === 'a' ? 'admin' : 'user', db });
  let n = 0;
  const own = (userId: string, itemId: string, quantity = 1, variant: string | null = 'plain', language = 'en') => db.insert(collectionEntry).values({ id: `e-${userId}-${n++}`, userId, itemId, quantity,
    language, variant, condition: variant ? 'NM' : 'sealed', createdAt: 'now', updatedAt: 'now' }).run();
  return { db, a: ctx('a'), b: ctx('b'), set, newer, byNumber, products, own,
    disable: () => db.update(catalogGame).set({ enabled: false }).where(eq(catalogGame.id, 'demo-game')).run() };
}
