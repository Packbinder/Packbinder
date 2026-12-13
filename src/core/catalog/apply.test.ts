import { eq } from 'drizzle-orm';
import { expect, test } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { catalogDb, moduleFixture, setRecord, card, numbered } from '../../../tests/helpers/catalog';
import { catalogItem, catalogCandidate, catalogSourceKey, catalogPriceKey, catalogSetImport } from '../db/schema/catalog';
import { applyBatch, createApplyRun } from './apply';
const tmp = useTmpDir(); const cleanup = useCleanup();
const makeRun = () => createApplyRun(moduleFixture, { now: new Date('2026-10-19T04:23:00Z') });
test('same primary key preserves ID, updates names and corrects Cardmarket keys and price keys', async () => {
  const db = await catalogDb(tmp(), cleanup); const run = makeRun(); applyBatch(db, run, [setRecord, card()]);
  const first = db.select().from(catalogItem).get()!; expect(first.id).toMatch(/^l_/);
  applyBatch(db, makeRun(), [card({ nameEn: 'Renamed', rarity: 'Rare', sourceKeys: [{ source: 'demo-source', externalId: 'card' }, { source: 'cardmarket', externalId: '101' }], priceKeys: [{ variant: 'plain', source: 'cardmarket', externalId: '101', field: 'trend' }] })]);
  expect(db.select().from(catalogItem).get()).toMatchObject({ id: first.id, nameEn: 'Renamed', rarity: 'Rare' });
  expect(db.select().from(catalogPriceKey).get()).toMatchObject({ externalId: '101', field: 'trend' });
  expect(db.select().from(catalogSourceKey).where(eq(catalogSourceKey.source, 'cardmarket')).get()?.externalId).toBe('101');
});
test('refresh without Cardmarket mappings preserves existing source and price keys until replaced', async () => {
  const db = await catalogDb(tmp(), cleanup); applyBatch(db, makeRun(), [setRecord, card()]);
  const before = db.select().from(catalogItem).get()!;
  const sourceKeys = db.select().from(catalogSourceKey).all(); const priceKeys = db.select().from(catalogPriceKey).all();
  applyBatch(db, makeRun(), [card({ nameEn: 'Refreshed', sourceKeys: [{ source: 'demo-source', externalId: 'card' }], priceKeys: [] })]);
  expect(db.select().from(catalogItem).get()).toMatchObject({ id: before.id, nameEn: 'Refreshed' });
  expect(db.select().from(catalogSourceKey).all()).toEqual(sourceKeys);
  expect(db.select().from(catalogPriceKey).all()).toEqual(priceKeys);
  applyBatch(db, makeRun(), [card({ sourceKeys: [{ source: 'demo-source', externalId: 'card' }, { source: 'cardmarket', externalId: '102' }], priceKeys: [{ variant: 'plain', source: 'cardmarket', externalId: '102', field: 'trend' }] })]);
  expect(db.select().from(catalogSourceKey).where(eq(catalogSourceKey.source, 'cardmarket')).get()?.externalId).toBe('102');
  expect(db.select().from(catalogPriceKey).get()?.externalId).toBe('102');
});
test('invalid cards become candidates; repeated open and decided inputs never create duplicates', async () => {
  const db = await catalogDb(tmp(), cleanup); const run = makeRun();
  const unknown = card(); applyBatch(db, run, [unknown]);
  expect(db.select().from(catalogCandidate).get()?.reason).toContain('Set unbekannt');
  applyBatch(db, run, [unknown]); expect(run.result().candidates).toMatchObject({ created: 1, alreadyOpen: 1 });
  db.update(catalogCandidate).set({ status: 'rejected' }).run(); applyBatch(db, run, [unknown]); expect(run.result().candidates.alreadyDecided).toBe(1);
  applyBatch(db, run, [setRecord, card({ number: '' }), card({ variants: ['unknown'] })]);
  expect(db.select().from(catalogCandidate).all().map(c => c.reason)).toEqual(expect.arrayContaining(['Set unbekannt', 'Nummer fehlt', 'Variante unbekannt']));
});
test('duplicates across a 500-record boundary and previous runs never overwrite the original', async () => {
  const db = await catalogDb(tmp(), cleanup); const run = makeRun(); applyBatch(db, run, [setRecord]);
  applyBatch(db, run, Array.from({ length: 500 }, (_, n) => numbered(n)));
  const duplicate = card({ number: ' 0 ', nameEn: 'Wrong', sourceKeys: [{ source: 'demo-source', externalId: 'other' }], priceKeys: [] });
  applyBatch(db, run, [duplicate]); applyBatch(db, makeRun(), [duplicate]);
  expect(db.select().from(catalogItem).where(eq(catalogItem.numberKey, '0')).get()?.nameEn).toBe('Demo Card');
  expect(db.select().from(catalogItem).all()).toHaveLength(500);
  expect(db.select().from(catalogCandidate).get()?.reason).toBe('Dublette');
});
test.each(['2', 'TG029'])('two prints sharing a secondary key keep both cards and only the first owns its key and price (%s)', async number => {
  const db = await catalogDb(tmp(), cleanup); const run = makeRun();
  applyBatch(db, run, [setRecord, card(), card({ number, sourceKeys: [{ source: 'demo-source', externalId: 'second' }, { source: 'cardmarket', externalId: '100' }] })]);
  const items = db.select().from(catalogItem).all(); expect(items).toHaveLength(2);
  const first = items.find(i => i.number === card().number)!; const second = items.find(i => i.number === number)!;
  expect(db.select().from(catalogSourceKey).where(eq(catalogSourceKey.source, 'cardmarket')).all()).toMatchObject([{ itemId: first.id, externalId: '100' }]);
  expect(db.select().from(catalogPriceKey).all()).toMatchObject([{ itemId: first.id, externalId: '100' }]);
  expect(db.select().from(catalogCandidate).all()).toHaveLength(0);
  expect(run.result().ambiguousKeys).toEqual([{ source: 'cardmarket', externalId: '100', ownerId: first.id, itemId: second.id }]);
});
test('an update with an occupied secondary key still updates the card and removes prices referring to that key', async () => {
  const db = await catalogDb(tmp(), cleanup);
  applyBatch(db, makeRun(), [setRecord, card(), card({ number: '2', sourceKeys: [{ source: 'demo-source', externalId: 'second' }], priceKeys: [] })]);
  const second = db.select().from(catalogItem).where(eq(catalogItem.number, '2')).get()!;
  // A previous release could retain an independently supplied price without a source key.
  db.insert(catalogPriceKey).values({ itemId: second.id, variant: 'plain', source: 'cardmarket', externalId: '100', field: 'trend' }).run();
  applyBatch(db, makeRun(), [card({ number: '2', nameEn: 'Updated', sourceKeys: [{ source: 'demo-source', externalId: 'second' }, { source: 'cardmarket', externalId: '100' }], priceKeys: [] })]);
  expect(db.select().from(catalogItem).where(eq(catalogItem.id, second.id)).get()?.nameEn).toBe('Updated');
  expect(db.select().from(catalogPriceKey).where(eq(catalogPriceKey.itemId, second.id)).all()).toEqual([]);
  expect(db.select().from(catalogCandidate).all()).toHaveLength(0);
});
test.each([false, true])('same primary key renumbers a card in place, including a set move (%s)', async moveSet => {
  const db = await catalogDb(tmp(), cleanup); applyBatch(db, makeRun(), [setRecord, card()]);
  const original = db.select().from(catalogItem).get()!;
  const setKey = { source: 'demo-source', externalId: 'other-set' };
  if (moveSet) applyBatch(db, makeRun(), [{ type: 'set', code: 'OTHER', nameEn: 'Synthetic Other Set', keys: [setKey], origin: { code: 'demo-source', nameEn: 'demo-source' } }]);
  const run = makeRun();
  applyBatch(db, run, [card({ number: '2', nameEn: 'Renumbered', ...(moveSet ? { setKey } : {}) })]);
  const items = db.select().from(catalogItem).all();
  expect(items).toMatchObject([{ id: original.id, number: '2', numberKey: '2', nameEn: 'Renumbered' }]);
  expect(items[0].setId === original.setId).toBe(!moveSet);
  expect(db.select().from(catalogCandidate).all()).toHaveLength(0);
  expect(run.result().ambiguousKeys).toEqual([]);
});
test('renumbering into another print remains a duplicate candidate', async () => {
  const db = await catalogDb(tmp(), cleanup); applyBatch(db, makeRun(), [setRecord, card(), numbered(2)]);
  const before = db.select().from(catalogItem).all();
  applyBatch(db, makeRun(), [card({ number: '2' })]);
  expect(db.select().from(catalogItem).all()).toEqual(before);
  expect(db.select().from(catalogCandidate).get()?.reason).toBe('Dublette');
});
test('primary keys owned by different objects still create a candidate', async () => {
  const db = await catalogDb(tmp(), cleanup); applyBatch(db, makeRun(), [setRecord, card(), numbered(2)]);
  const before = db.select().from(catalogItem).all();
  applyBatch(db, makeRun(), [card({ number: '3', sourceKeys: [{ source: 'demo-source', externalId: 'card' }, { source: 'demo-source', externalId: 'card-2' }], priceKeys: [] })]);
  expect(db.select().from(catalogItem).all()).toEqual(before);
  expect(db.select().from(catalogCandidate).get()?.reason).toBe('Zuordnung belegt');
});
test('sealed switches its primary key when a secondary key proves the same product (P7)', async () => {
  const db = await catalogDb(tmp(), cleanup); const run = makeRun();
  const sealed = (id: string) => ({ type: 'sealed' as const, nameEn: `Synthetic ${id}`, keys: [{ source: 'demo-source', externalId: id }, { source: 'cardmarket', externalId: 'box' }], category: { source: 'cardmarket', value: 'Box' }, priceKeys: [{ source: 'cardmarket', externalId: 'box', field: 'trend' }], origin: { nameEn: 'demo-source' } });
  applyBatch(db, run, [sealed('uuid-1')]);
  const original = db.select().from(catalogItem).get()!;
  applyBatch(db, run, [sealed('uuid-2')]);
  expect(db.select().from(catalogItem).all()).toMatchObject([{ id: original.id, nameEn: 'Synthetic uuid-2' }]);
  expect(db.select().from(catalogSourceKey).where(eq(catalogSourceKey.source, 'demo-source')).all()).toMatchObject([{ itemId: original.id, externalId: 'uuid-2' }]);
  expect(db.select().from(catalogSourceKey).where(eq(catalogSourceKey.source, 'cardmarket')).all()).toMatchObject([{ itemId: original.id, externalId: 'box' }]);
  expect(db.select().from(catalogPriceKey).all()).toMatchObject([{ itemId: original.id, externalId: 'box' }]);
  expect(db.select().from(catalogCandidate).all()).toHaveLength(0);
  expect(run.result().ambiguousKeys).toEqual([]);
});
test('sealed positive list, optional set and updates; completion and atomic batch rollback', async () => {
  const db = await catalogDb(tmp(), cleanup); const run = makeRun();
  applyBatch(db, run, [setRecord, { type: 'sealed', nameEn: 'Box', category: { source: 'cardmarket', value: 'Box' }, keys: [{ source: 'cardmarket', externalId: '300' }], priceKeys: [], origin: { nameEn: 'cardmarket' } }, { type: 'sealed', nameEn: 'Dice', category: { source: 'cardmarket', value: 'Dice' }, keys: [{ source: 'cardmarket', externalId: '301' }], priceKeys: [], origin: {} }]);
  applyBatch(db, run, [{ type: 'sealed', nameEn: 'New Box', category: { source: 'cardmarket', value: 'Box' }, keys: [{ source: 'cardmarket', externalId: '300' }], priceKeys: [], origin: {} }, { type: 'set-complete', setKey: { source: 'demo-source', externalId: 'set' } }]);
  expect(run.result().skipped.category).toBe(1); expect(db.select().from(catalogItem).all()).toHaveLength(1);
  expect(db.select().from(catalogItem).get()).toMatchObject({ nameEn: 'New Box', setId: null });
  expect(db.select().from(catalogSetImport).get()?.status).toBe('complete');
  const before = run.result();
  expect(() => applyBatch(db, run, [numbered(1), { type: 'invalid' } as never])).toThrow();
  expect(db.select().from(catalogItem).all()).toHaveLength(1); expect(run.result()).toEqual(before);
});

test('an update without a set mapping preserves the previously resolved sealed set', async () => {
  const db = await catalogDb(tmp(), cleanup); const run = makeRun();
  const sealed = { type: 'sealed' as const, nameEn: 'Box', category: { source: 'cardmarket', value: 'Box' }, keys: [{ source: 'cardmarket', externalId: '300' }], priceKeys: [], origin: { nameEn: 'cardmarket' } };
  applyBatch(db, run, [setRecord, { ...sealed, setKey: { source: 'demo-source', externalId: 'set' } }]);
  const setId = db.select().from(catalogItem).get()!.setId;
  applyBatch(db, makeRun(), [sealed]);
  expect(db.select().from(catalogItem).get()?.setId).toBe(setId);
});
test('a new primary key with the same secondary key preserves the existing print ID', async () => {
  const db = await catalogDb(tmp(), cleanup); applyBatch(db, makeRun(), [setRecord, card()]);
  const original = db.select().from(catalogItem).get()!;
  applyBatch(db, makeRun(), [card({ nameEn: 'Updated', sourceKeys: [{ source: 'demo-source', externalId: 'other' }, { source: 'cardmarket', externalId: '100' }] })]);
  expect(db.select().from(catalogCandidate).all()).toHaveLength(0);
  expect(db.select().from(catalogItem).all()).toMatchObject([{ id: original.id, nameEn: 'Updated' }]);
  expect(db.select().from(catalogSourceKey).where(eq(catalogSourceKey.source, 'demo-source')).all()).toMatchObject([{ itemId: original.id, externalId: 'other' }]);
});

test('sealed partial refresh using only another known source key still resolves the existing product', async () => {
  const db = await catalogDb(tmp(), cleanup);
  const sealed = { type: 'sealed' as const, nameEn: 'Synthetic Box', category: { source: 'cardmarket', value: 'Box' }, keys: [{ source: 'demo-source', externalId: 'box' }, { source: 'demo-alt', externalId: 'box-alt' }], priceKeys: [], origin: { nameEn: 'demo-source' } };
  applyBatch(db, makeRun(), [sealed]); const original = db.select().from(catalogItem).get()!;
  applyBatch(db, makeRun(), [{ ...sealed, nameEn: 'Updated Box', keys: [{ source: 'demo-alt', externalId: 'box-alt' }] }]);
  expect(db.select().from(catalogItem).all()).toMatchObject([{ id: original.id, nameEn: 'Updated Box' }]);
  expect(db.select().from(catalogSourceKey).all()).toHaveLength(2);
  expect(db.select().from(catalogCandidate).all()).toHaveLength(0);
});
