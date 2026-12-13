import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { addEntry } from '../collection/commands';
import { collectionEntry, importPending } from '../db/schema/collection';
import { exportCollection } from './export';
import { restoreCollection } from './restore';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());

// Spec Grading §4: Export und Wiederherstellen tragen die Felder; ältere Exporte bleiben lesbar (fehlend heißt roh).
const GRADE = ['gradeCompany', 'gradeLabel', 'gradeCert'];
async function exported() {
  const d = await collectionDb(tmp(), cleanup);
  await addEntry(d.a, { ...d.input, quantity: 2 });
  await addEntry(d.a, { ...d.input, gradeCompany: 'PSA', gradeLabel: '10', gradeCert: 'c-1' });
  await addEntry(d.a, { itemId: 'sealed-item', quantity: 1, language: 'en', condition: 'sealed' });
  return { ...d, file: await exportCollection(d.a) };
}
const restored = (d: Awaited<ReturnType<typeof exported>>) => d.db.select().from(collectionEntry).where(eq(collectionEntry.userId, 'b')).all().map(r => [r.quantity, r.gradeCompany, r.gradeLabel, r.gradeCert]).sort();
const code = (promise: Promise<unknown>) => promise.then(() => 'ok', (e: { body?: { code?: string } }) => e.body?.code);
const patched = (d: Awaited<ReturnType<typeof exported>>, patch: Record<string, unknown>, which = (e: { gradeCompany?: string | null }) => e.gradeCompany === 'PSA') =>
  JSON.stringify({ ...d.file, entries: d.file.entries.map(e => (which(e) ? { ...e, ...patch } : e)) });

test('export and restore keep company, label and certificate', async () => {
  const d = await exported();
  expect(d.file.entries.map(e => [e.quantity, e.gradeCompany, e.gradeLabel, e.gradeCert]).sort()).toEqual([[1, null, null, null], [1, 'PSA', '10', 'c-1'], [2, null, null, null]]);
  await restoreCollection(d.b, JSON.stringify(d.file));
  expect(restored(d)).toEqual([[1, null, null, null], [1, 'PSA', '10', 'c-1'], [2, null, null, null]]);
});

test('an older export without the fields restores raw entries', async () => {
  const d = await exported();
  await restoreCollection(d.b, JSON.stringify({ ...d.file, entries: d.file.entries.map(e => Object.fromEntries(Object.entries(e).filter(([key]) => !GRADE.includes(key)))) }));
  expect(restored(d)).toEqual([[1, null, null, null], [1, null, null, null], [2, null, null, null]]);
});

test.each([
  ['unknown company', { gradeCompany: 'XYZ' }, 'INVALID_GRADE_COMPANY'],
  ['label too long', { gradeLabel: 'x'.repeat(13) }, 'INVALID_GRADE_LABEL'],
  ['certificate too long', { gradeCert: 'x'.repeat(31) }, 'INVALID_GRADE_CERT'],
  ['company without label', { gradeLabel: null }, 'INVALID_GRADE'],
])('restore rejects %s', async (_name, patch, expected) => {
  const d = await exported();
  expect(await code(restoreCollection(d.b, patched(d, patch)))).toBe(expected);
});

test('restore rejects a graded sealed entry', async () => {
  const d = await exported();
  expect(await code(restoreCollection(d.b, patched(d, { gradeCompany: 'PSA', gradeLabel: '10' }, e => e.gradeCompany === null && (e as unknown as { condition: string }).condition === 'sealed')))).toBe('NOT_GRADABLE');
});

test('rows of the list “Zu klären” travel with their grade; rules hold there too', async () => {
  const d = await exported();
  const row = { id: 'p1', reason: 'csv', kind: 'card' as const, gameId: 'demo-game', name: 'Synthetic', setName: null, number: null, category: null, variant: null, language: 'en', condition: 'NM', quantity: 1,
    purchaseMinor: null, purchaseCurrency: 'EUR', purchaseDate: null, folderId: null, note: '', status: 'active' as const, statusAt: null, openedFromEntryId: null, itemId: null, createdAt: '2026-10-01T00:00:00.000Z' };
  await restoreCollection(d.b, JSON.stringify({ ...d.file, pending: [{ ...row, gradeCompany: 'CGC', gradeLabel: '9.5', gradeCert: 'z' }] }));
  expect(d.db.select().from(importPending).where(eq(importPending.userId, 'b')).all().map(r => [r.gradeCompany, r.gradeLabel, r.gradeCert])).toEqual([['CGC', '9.5', 'z']]);
  expect((await exportCollection(d.b)).pending?.[0]).toMatchObject({ gradeCompany: 'CGC', gradeLabel: '9.5', gradeCert: 'z' });
  // Ältere Datei ohne die Felder: roh.
  await restoreCollection(d.c, JSON.stringify({ ...d.file, pending: [row] }));
  expect(d.db.select().from(importPending).where(eq(importPending.userId, 'c')).all().map(r => r.gradeCompany)).toEqual([null]);
});

test('restore rejects a pending row with half a grade or a graded sealed row', async () => {
  const d = await exported();
  const row = { id: 'p1', reason: 'csv', kind: 'card' as const, gameId: 'demo-game', name: 'Synthetic', setName: null, number: null, category: null, variant: null, language: 'en', condition: 'NM', quantity: 1,
    purchaseMinor: null, purchaseCurrency: 'EUR', purchaseDate: null, folderId: null, note: '', status: 'active' as const, statusAt: null, openedFromEntryId: null, itemId: null, createdAt: '2026-10-01T00:00:00.000Z' };
  expect(await code(restoreCollection(d.b, JSON.stringify({ ...d.file, pending: [{ ...row, gradeCompany: 'PSA' }] })))).toBe('INVALID_GRADE');
  expect(await code(restoreCollection(d.b, JSON.stringify({ ...d.file, pending: [{ ...row, kind: 'sealed', gradeCompany: 'PSA', gradeLabel: '10' }] })))).toBe('NOT_GRADABLE');
});
