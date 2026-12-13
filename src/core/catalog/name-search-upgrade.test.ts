import { eq } from 'drizzle-orm';
import { expect, test } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { card, catalogDb, moduleFixture, setRecord } from '../../../tests/helpers/catalog';
import { catalogItem } from '../db/schema/catalog';
import { applyBatch, createApplyRun } from './apply';
import { upgradeNameSearch } from './name-search-upgrade';
const tmp = useTmpDir(); const cleanup = useCleanup();

test('older package imports gain the German name in the search field once; rows without German name stay untouched', async () => {
  const db = await catalogDb(tmp(), cleanup);
  applyBatch(db, createApplyRun(moduleFixture, { now: new Date() }), [setRecord, card(), card({ number: '2', nameDe: undefined, sourceKeys: [{ source: 'demo-source', externalId: 'card-2' }], priceKeys: [] })]);
  const rows = db.select().from(catalogItem).all(); const german = rows.find(r => r.nameDe)!; const english = rows.find(r => !r.nameDe)!;
  db.update(catalogItem).set({ nameSearch: 'demo card' }).where(eq(catalogItem.id, german.id)).run();
  db.update(catalogItem).set({ nameSearch: 'english only ' }).where(eq(catalogItem.id, english.id)).run();
  expect(upgradeNameSearch(db)).toBe(1);
  expect(db.select().from(catalogItem).where(eq(catalogItem.id, german.id)).get()!.nameSearch).toBe('demo card uberraschung');
  expect(db.select().from(catalogItem).where(eq(catalogItem.id, english.id)).get()!.nameSearch).toBe('english only ');
  expect(upgradeNameSearch(db)).toBe(0);
});
