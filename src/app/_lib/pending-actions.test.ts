import { signUpConfirmed as signUpServer } from '../../../tests/helpers/auth';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cookieHeaders, startTestRuntime, TEST_PASSWORD, validBody } from '../../../tests/helpers/auth';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { card, moduleFixture, setRecord } from '../../../tests/helpers/catalog';
import { formScope } from '../../core/auth/form-scope';
import { signInServer } from '../../core/auth/policy';
import { applyBatch, createApplyRun } from '../../core/catalog/apply';
import { catalogGame, catalogItem } from '../../core/db/schema/catalog';
import { collectionEntry, importPending } from '../../core/db/schema/collection';
import { importPlan } from '../../core/exchange/import';
import type { ImportPending } from '../../core/exchange/import-plan';

// Nachtrag Abgleich §2: Liste „Zu klären“ über userAction mit Kontokennung (Schnittstelle für K3).
const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock('next/headers', () => ({ headers: async () => request.headers }));
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
const actions = await import('./pending-actions');
const tmp = useTmpDir(); const cleanup = useCleanup();
beforeEach(() => { request.headers = new Headers(); });
afterEach(() => { vi.unstubAllEnvs(); });

test('pending actions need a session and the own scope; they list, assign, choose a language, create an own product and discard', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const rt = await startTestRuntime({ dir: tmp(), env: { REGISTRATION_OPEN: 'true' }, cleanup });
  rt.db.update(catalogGame).set({ enabled: true }).where(eq(catalogGame.id, 'demo-game')).run();
  applyBatch(rt.db, createApplyRun(moduleFixture, { now: new Date('2026-09-01T12:00:00Z') }), [setRecord, card()]);
  const itemId = rt.db.select().from(catalogItem).get()!.id;
  const { user } = await signUpServer(validBody('a@example.test'));
  const row = (over: Partial<ImportPending>): ImportPending => ({ reason: 'unmatched-not-found', kind: 'card', gameId: 'demo-game', name: 'Synthetic pending', setName: null,
    number: null, category: null, variant: 'plain', language: 'en', condition: 'NM', quantity: 1, purchaseMinor: null, purchaseCurrency: 'EUR', purchaseDate: null,
    folderRef: null, note: '', ...over });
  await importPlan({ userId: user.id, role: 'user' }, { folders: [], ownProducts: [], entries: [], pending: [row({ name: 'To assign' }),
    row({ name: 'To choose', reason: 'language-choice', language: null, itemId }), row({ name: 'Own box', kind: 'sealed', variant: null, condition: 'sealed', category: 'booster' }),
    row({ name: 'To discard' })] }, { marker: 'synthetic-import:actions' });
  const scope = await formScope(user.id);
  expect(await actions.pendingOverviewAction(scope)).toEqual({ ok: false, code: 'UNAUTHORIZED' });
  request.headers = cookieHeaders((await signInServer({ email: 'a@example.test', password: TEST_PASSWORD })).headers);
  expect(await actions.discardPendingAction('other-scope', 'x')).toEqual({ ok: false, code: 'ACCOUNT_CHANGED' });
  const overview = await actions.pendingOverviewAction(scope);
  if (!overview.ok) throw new Error(overview.code);
  expect(overview.data.count).toBe(4);
  const id = (name: string) => overview.data.rows.find(r => r.name === name)!.id;
  expect(await actions.assignPendingAction(scope, id('To assign'), { itemId, variant: 'nope' })).toMatchObject({ ok: false, code: 'INVALID_VARIANT' });
  expect(await actions.assignPendingAction(scope, id('To assign'), { itemId })).toMatchObject({ ok: true, data: { merged: false } });
  expect(await actions.assignPendingAction(scope, id('To assign'), { itemId })).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  expect(await actions.choosePendingLanguageAction(scope, id('To choose'), 'en')).toMatchObject({ ok: true, data: { merged: true } });
  expect(await actions.pendingAsOwnProductAction(scope, id('Own box'), { name: 'Renamed box' })).toMatchObject({ ok: true, data: { ownProductId: expect.stringMatching(/^u_/) } });
  expect(await actions.discardPendingAction(scope, id('To discard'))).toEqual({ ok: true, data: {} });
  expect(rt.db.select().from(importPending).all()).toEqual([]);
  expect(rt.db.select().from(collectionEntry).all().map(e => [e.itemId === itemId ? 'card' : 'own', e.quantity]).sort()).toEqual([['card', 2], ['own', 1]]);
});
