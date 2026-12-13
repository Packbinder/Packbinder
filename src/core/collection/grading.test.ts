import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { collectionEntry } from '../db/schema/collection';
import { addEntry, arriveEntry, updateEntry } from './commands';
import { gradeBadge } from './grading';
import { createOwnProduct } from './products';
import { addOpeningContent, openEntry, resetOpening } from './opening';
import { sellEntry, unsellEntry } from './sale';
import type { Entry, EntryInput } from './types';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());

// Spec Grading §1 und §5: Firma und Note nur zusammen, nur Karten; ein gegradeter Posten ist ein eigener Stapel auf jedem Weg.
const PSA10 = { gradeCompany: 'PSA', gradeLabel: '10' };
const SALE = { date: '2026-10-20', priceMinor: 400, currency: 'EUR' };
async function setup() {
  const d = await collectionDb(tmp(), cleanup);
  const add = async (input: EntryInput, opts: { merge?: boolean; ordered?: boolean } = {}): Promise<Entry> => { const r = await addEntry(d.a, input, opts); if (!('entry' in r)) throw new Error('dup'); return r.entry; };
  const rows = () => d.db.select().from(collectionEntry).where(eq(collectionEntry.userId, 'a')).orderBy(collectionEntry.createdAt, collectionEntry.id).all();
  const grades = () => rows().map(r => [r.status, r.quantity, r.gradeCompany, r.gradeLabel, r.gradeCert]);
  const box = () => add({ itemId: 'sealed-item', quantity: 1, language: 'en', condition: 'sealed', purchaseMinor: 1000 });
  return { ...d, add, rows, grades, box };
}
const code = (promise: Promise<unknown>) => promise.then(() => 'ok', (e: { body?: { code?: string } }) => e.body?.code);

test('a card is stored with company, label and certificate, without surrounding spaces', async () => {
  const t = await setup();
  const entry = await t.add({ ...t.input, gradeCompany: 'BGS', gradeLabel: ' Pristine 10 ', gradeCert: ' 0012345 ' });
  expect(entry).toMatchObject({ gradeCompany: 'BGS', gradeLabel: 'Pristine 10', gradeCert: '0012345' });
  expect(await t.add({ ...t.input, gradeCompany: 'other', gradeLabel: 'Black Label' })).toMatchObject({ gradeCompany: 'other', gradeLabel: 'Black Label', gradeCert: null });
});

test.each([
  ['company without label', { gradeCompany: 'PSA' }, 'INVALID_GRADE'],
  ['label without company', { gradeLabel: '10' }, 'INVALID_GRADE'],
  ['blank label', { gradeCompany: 'PSA', gradeLabel: '   ' }, 'INVALID_GRADE'],
  ['certificate without company', { gradeCert: '123' }, 'INVALID_GRADE'],
  ['unknown company', { gradeCompany: 'XYZ', gradeLabel: '10' }, 'INVALID_GRADE_COMPANY'],
  ['label of 13 characters', { gradeCompany: 'PSA', gradeLabel: 'x'.repeat(13) }, 'INVALID_GRADE_LABEL'],
  ['certificate of 31 characters', { ...PSA10, gradeCert: 'x'.repeat(31) }, 'INVALID_GRADE_CERT'],
])('%s is rejected', async (_name, grade, expected) => {
  const t = await setup();
  expect(await code(addEntry(t.a, { ...t.input, ...grade }))).toBe(expected);
  const raw = await t.add({ ...t.input, condition: 'EX' });
  expect(await code(updateEntry(t.a, raw.id, grade))).toBe(expected);
});

test('limits are inclusive and empty fields mean a raw card', async () => {
  const t = await setup();
  expect(await t.add({ ...t.input, gradeCompany: 'SGC', gradeLabel: 'x'.repeat(12), gradeCert: 'y'.repeat(30) })).toMatchObject({ gradeCompany: 'SGC' });
  expect(await t.add({ ...t.input, condition: 'EX', gradeCompany: '', gradeLabel: '', gradeCert: '' })).toMatchObject({ gradeCompany: null, gradeLabel: null, gradeCert: null });
});

test('sealed cannot be graded, neither from the catalog nor as an own product', async () => {
  const t = await setup();
  expect(await code(addEntry(t.a, { itemId: 'sealed-item', quantity: 1, language: 'en', condition: 'sealed', ...PSA10 }))).toBe('NOT_GRADABLE');
  const own = await createOwnProduct(t.a, { gameId: 'demo-game', kind: 'sealed', name: 'Synthetic Box', category: 'booster', languages: ['en'] });
  expect(await code(addEntry(t.a, { ownProductId: own.ownProduct.id, quantity: 1, language: 'en', condition: 'sealed', ...PSA10 }))).toBe('NOT_GRADABLE');
  const box = await t.box();
  expect(await code(updateEntry(t.a, box.id, PSA10))).toBe('NOT_GRADABLE');
});

test('a graded card and a raw card with equal traits stay two stacks when adding', async () => {
  const t = await setup();
  const raw = await t.add({ ...t.input, purchaseMinor: 100 });
  const psa = await t.add({ ...t.input, purchaseMinor: 100, ...PSA10 }, { merge: true });
  expect(psa.id).not.toBe(raw.id);
  // Gleiches Grading ist dieselbe Karte im selben Stapel; anderes Zertifikat, andere Note oder andere Firma nicht.
  expect(await addEntry(t.a, { ...t.input, purchaseMinor: 100, ...PSA10 })).toMatchObject({ duplicateOf: { id: psa.id } });
  expect((await t.add({ ...t.input, purchaseMinor: 100, ...PSA10 }, { merge: true })).quantity).toBe(2);
  for (const other of [{ ...PSA10, gradeCert: '1' }, { gradeCompany: 'PSA', gradeLabel: '9' }, { gradeCompany: 'BGS', gradeLabel: '10' }])
    expect((await t.add({ ...t.input, purchaseMinor: 100, ...other }, { merge: true })).quantity).toBe(1);
  expect(t.rows()).toHaveLength(5);
  expect(t.rows().find(r => r.id === raw.id)!.quantity).toBe(1);
});

test('editing sets and removes the grade, a patch without it keeps it; a sold entry refuses it', async () => {
  const t = await setup();
  const entry = await t.add(t.input);
  expect(await updateEntry(t.a, entry.id, { ...PSA10, gradeCert: 'c1' })).toMatchObject({ ...PSA10, gradeCert: 'c1' });
  expect(await updateEntry(t.a, entry.id, { quantity: 2 })).toMatchObject({ ...PSA10, gradeCert: 'c1', quantity: 2 });
  expect(await updateEntry(t.a, entry.id, { gradeCompany: null, gradeLabel: null, gradeCert: null })).toMatchObject({ gradeCompany: null, gradeLabel: null, gradeCert: null });
  const sold = await sellEntry(t.a, (await updateEntry(t.a, entry.id, { quantity: 1, ...PSA10 })).id, 1, SALE);
  expect(await code(updateEntry(t.a, sold.id, { gradeLabel: '9' }))).toBe('ENTRY_SOLD');
  expect(await updateEntry(t.a, sold.id, { note: 'Binder' })).toMatchObject({ ...PSA10, note: 'Binder' });
});

test('a partial sale keeps the grade on both parts; taking it back only merges with the same grade', async () => {
  const t = await setup();
  await t.add({ ...t.input, quantity: 2 });
  const psa = await t.add({ ...t.input, quantity: 3, ...PSA10 });
  const sold = await sellEntry(t.a, psa.id, 2, SALE);
  expect(sold).toMatchObject({ status: 'sold', quantity: 2, ...PSA10 });
  expect(t.grades().sort()).toEqual([['active', 1, 'PSA', '10', null], ['active', 2, null, null, null], ['sold', 2, 'PSA', '10', null]]);
  await unsellEntry(t.a, sold.id);
  expect(t.grades().sort()).toEqual([['active', 2, null, null, null], ['active', 3, 'PSA', '10', null]]);
});

test('an ordered graded card arrives into its own stack, never into the raw one', async () => {
  const t = await setup();
  const raw = await t.add({ ...t.input, purchaseMinor: 100 });
  const ordered = await t.add({ ...t.input, purchaseMinor: 100, ...PSA10 }, { ordered: true });
  const arrived = await arriveEntry(t.a, ordered.id, 1);
  expect(arrived.id).not.toBe(raw.id);
  expect(arrived).toMatchObject({ status: 'active', ...PSA10 });
  expect(t.rows()).toHaveLength(2);
});

test('opening content keeps the grade; raw and graded twins are not recombined when distributing', async () => {
  const t = await setup();
  const box = await t.box();
  const opened = await openEntry(t.a, box.id, { quantity: 1, date: '2026-10-01' }, [{ ...t.input, quantity: 2 }, { ...t.input, quantity: 2, ...PSA10 }]);
  const content = () => t.rows().filter(r => r.openedFromEntryId === opened.id).map(r => [r.quantity, r.gradeCompany, r.purchaseMinor]);
  expect(content()).toEqual([[2, null, 250], [2, 'PSA', 250]]);
  // Neue Verteilung: Rundungszwillinge werden zusammengeführt, aber nie über das Grading hinweg.
  await addOpeningContent(t.a, opened.id, [{ ...t.input, condition: 'EX' }]);
  expect(content()).toEqual([[2, null, 200], [2, 'PSA', 200], [1, null, 200]]);
  await resetOpening(t.a, opened.id, 'detach');
  expect(t.grades().sort()).toEqual([['active', 1, null, null, null], ['active', 1, null, null, null], ['active', 2, null, null, null], ['active', 2, 'PSA', '10', null]]);
});

test('the mark names company and grade; other only the grade', () => {
  expect(gradeBadge('PSA', '10')).toBe('PSA 10');
  expect(gradeBadge('other', 'Black Label')).toBe('Black Label');
});
