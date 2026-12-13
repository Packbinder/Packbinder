import { signUpConfirmed as signUpServer } from '../../../tests/helpers/auth';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cookieHeaders, startTestRuntime, TEST_PASSWORD, validBody } from '../../../tests/helpers/auth';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { formScope } from '../../core/auth/form-scope';
import { signInServer } from '../../core/auth/policy';
import { addEntry } from '../../core/collection/commands';
import { createOwnProduct } from '../../core/collection/products';
import { catalogGame, catalogItem } from '../../core/db/schema/catalog';
import { collectionEntry } from '../../core/db/schema/collection';
import { applyBatch, createApplyRun } from '../../core/catalog/apply';
import { card, moduleFixture, setRecord } from '../../../tests/helpers/catalog';

// Plan Öffnen O2 → O3: Öffnen, Vorschau, Inhalt ergänzen und Zurücksetzen über userAction mit Kontokennung.
const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock('next/headers', () => ({ headers: async () => request.headers }));
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
const actions = await import('./opening-actions');
const tmp = useTmpDir(); const cleanup = useCleanup();
beforeEach(() => { request.headers = new Headers(); });
afterEach(() => { vi.unstubAllEnvs(); });

test('opening actions need a session and the own scope; they open, preview, add and reset', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const rt = await startTestRuntime({ dir: tmp(), env: { REGISTRATION_OPEN: 'true' }, cleanup });
  rt.db.update(catalogGame).set({ enabled: true }).where(eq(catalogGame.id, 'demo-game')).run();
  const { user } = await signUpServer(validBody('a@example.test'));
  const ctx = { userId: user.id, role: 'admin' as const };
  const product = async (name: string) => (await createOwnProduct(ctx, { gameId: 'demo-game', kind: 'sealed', name, category: 'booster', languages: ['en'] })).ownProduct.id;
  const box = await addEntry(ctx, { ownProductId: await product('Synthetic display'), quantity: 2, language: 'en', condition: 'sealed', purchaseMinor: 900 });
  if (!('entry' in box)) throw new Error('dup');
  const booster = await product('Synthetic booster');
  const line = { ownProductId: booster, quantity: 3, language: 'en', condition: 'sealed' };
  const scope = await formScope(user.id);
  const open = { quantity: 1, date: '2026-10-01' };
  expect(await actions.openEntryAction(scope, box.entry.id, open, [line])).toEqual({ ok: false, code: 'UNAUTHORIZED' });
  request.headers = cookieHeaders((await signInServer({ email: 'a@example.test', password: TEST_PASSWORD })).headers);
  expect(await actions.openEntryAction('other-scope', box.entry.id, open, [line])).toEqual({ ok: false, code: 'ACCOUNT_CHANGED' });
  // Vorschau: eigene Produkte haben keinen Marktwert → gleichmäßig, 900 / 3 = 300 je Booster; nichts geschrieben.
  const preview = await actions.previewOpeningAction(scope, box.entry.id, [line], open);
  expect(preview).toMatchObject({ ok: true, data: { opening: { status: 'opened', quantity: 1 }, content: [{ quantity: 3, purchaseMinor: 300 }], unassignedMinor: 0 } });
  expect(rt.db.select().from(collectionEntry).all().map(r => r.status)).toEqual(['active']);
  const opened = await actions.openEntryAction(scope, box.entry.id, open, [line]);
  if (!opened.ok) throw new Error(opened.code);
  const added = await actions.addOpeningContentAction(scope, opened.data.id, [{ ...line, quantity: 1, purchaseMinor: 100 }]);
  expect(added).toMatchObject({ ok: true, data: { contentCostMinor: 900, manualExceeds: false } });
  expect(await actions.addOpeningContentAction(scope, opened.data.id, [{ ...line, quantity: 'x' as unknown as number }])).toMatchObject({ ok: false, code: 'INVALID_QUANTITY' });
  expect(await actions.resetOpeningAction(scope, opened.data.id, 'wipe' as 'remove')).toMatchObject({ ok: false, code: 'INVALID_RESET_MODE' });
  expect(await actions.resetOpeningAction(scope, opened.data.id, 'remove')).toEqual({ ok: true, data: { id: box.entry.id } });
  expect(rt.db.select().from(collectionEntry).all().map(r => [r.status, r.quantity])).toEqual([['active', 2]]);
});

// Nachbesserung PR #59, high 3: die Inhalt-Suche findet Karten und Sealed, mit Art, Varianten (beschriftet) und Sprachen.
test('the content search finds cards and sealed products with their variants', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const rt = await startTestRuntime({ dir: tmp(), env: { REGISTRATION_OPEN: 'true' }, cleanup });
  rt.db.update(catalogGame).set({ enabled: true }).where(eq(catalogGame.id, 'demo-game')).run();
  applyBatch(rt.db, createApplyRun(moduleFixture, { now: new Date('2026-09-01T12:00:00Z') }), [setRecord, card()]);
  const { user } = await signUpServer(validBody('a@example.test'));
  const ctx = { userId: user.id, role: 'admin' as const };
  await createOwnProduct(ctx, { gameId: 'demo-game', kind: 'sealed', name: 'Demo Booster', category: 'booster', languages: ['en'] });
  request.headers = cookieHeaders((await signInServer({ email: 'a@example.test', password: TEST_PASSWORD })).headers);
  const result = await actions.openingSearchAction(await formScope(user.id), 'demo-game', 'demo', 'de');
  if (!result.ok) throw new Error(result.code);
  expect(result.data.map(h => [h.kind, h.name, h.own, h.variants.map(v => v.id)])).toEqual([
    ['card', 'Überraschung', false, ['plain']], ['sealed', 'Demo Booster', true, []]]);
  expect(result.data[0].variants[0].label).toBe('Normal');
});

// Spec Grading §1: Das Merkmal einer Inhalts-Zeile kommt beim Senden an.
test('content lines carry the grade to the opening', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const rt = await startTestRuntime({ dir: tmp(), env: { REGISTRATION_OPEN: 'true' }, cleanup });
  rt.db.update(catalogGame).set({ enabled: true }).where(eq(catalogGame.id, 'demo-game')).run();
  applyBatch(rt.db, createApplyRun(moduleFixture, { now: new Date('2026-09-01T12:00:00Z') }), [setRecord, card()]);
  const { user } = await signUpServer(validBody('a@example.test'));
  const ctx = { userId: user.id, role: 'admin' as const };
  const own = await createOwnProduct(ctx, { gameId: 'demo-game', kind: 'sealed', name: 'Synthetic display', category: 'booster', languages: ['en'] });
  const box = await addEntry(ctx, { ownProductId: own.ownProduct.id, quantity: 1, language: 'en', condition: 'sealed', purchaseMinor: 900 }); if (!('entry' in box)) throw new Error('dup');
  request.headers = cookieHeaders((await signInServer({ email: 'a@example.test', password: TEST_PASSWORD })).headers);
  const itemId = rt.db.select().from(catalogItem).where(eq(catalogItem.kind, 'card')).get()!.id;
  const raw = { itemId, quantity: 1, language: 'en', variant: 'plain', condition: 'NM' };
  const opened = await actions.openEntryAction(await formScope(user.id), box.entry.id, { quantity: 1, date: '2026-10-01' }, [raw, { ...raw, gradeCompany: 'PSA', gradeLabel: '10', gradeCert: 'c-1' }]);
  if (!opened.ok) throw new Error(opened.code);
  expect(rt.db.select().from(collectionEntry).where(eq(collectionEntry.openedFromEntryId, opened.data.id)).all().map(r => [r.gradeCompany, r.gradeLabel, r.gradeCert])).toEqual([[null, null, null], ['PSA', '10', 'c-1']]);
});
