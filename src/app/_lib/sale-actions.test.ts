import { signUpConfirmed as signUpServer } from '../../../tests/helpers/auth';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cookieHeaders, startTestRuntime, TEST_PASSWORD, validBody } from '../../../tests/helpers/auth';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { formScope } from '../../core/auth/form-scope';
import { signInServer } from '../../core/auth/policy';
import { addEntry } from '../../core/collection/commands';
import { createOwnProduct } from '../../core/collection/products';
import { catalogGame } from '../../core/db/schema/catalog';
import { collectionEntry } from '../../core/db/schema/collection';

// Spec Verkaufen §1: Verkaufen, Verkauf bearbeiten und „Doch nicht verkauft“ über userAction mit Kontokennung; Fehler am Feld.
const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock('next/headers', () => ({ headers: async () => request.headers }));
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
const actions = await import('./sale-actions');
const tmp = useTmpDir(); const cleanup = useCleanup();
beforeEach(() => { request.headers = new Headers(); });
afterEach(() => { vi.unstubAllEnvs(); });

test('sale actions need a session and the own scope; they sell part, edit and take back', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const rt = await startTestRuntime({ dir: tmp(), env: { REGISTRATION_OPEN: 'true' }, cleanup });
  rt.db.update(catalogGame).set({ enabled: true }).where(eq(catalogGame.id, 'demo-game')).run();
  const { user } = await signUpServer(validBody('a@example.test'));
  const ctx = { userId: user.id, role: 'admin' as const };
  const own = (await createOwnProduct(ctx, { gameId: 'demo-game', kind: 'sealed', name: 'Synthetic box', category: 'booster', languages: ['en'] })).ownProduct.id;
  const box = await addEntry(ctx, { ownProductId: own, quantity: 3, language: 'en', condition: 'sealed', purchaseMinor: 900 });
  if (!('entry' in box)) throw new Error('dup');
  const form = (entries: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(entries)) f.set(k, v); return f; };
  const sale = { saleDate: '2026-10-20', salePrice: '12,50', saleCurrency: 'EUR', saleFees: '1', salePlatform: 'Synthetic', note: '' };
  const scope = await formScope(user.id);
  expect(await actions.sellEntryAction(scope, box.entry.id, form({ ...sale, quantity: '1' }))).toEqual({ ok: false, code: 'UNAUTHORIZED' });
  request.headers = cookieHeaders((await signInServer({ email: 'a@example.test', password: TEST_PASSWORD })).headers);
  expect(await actions.sellEntryAction('other-scope', box.entry.id, form({ ...sale, quantity: '1' }))).toEqual({ ok: false, code: 'ACCOUNT_CHANGED' });
  expect(await actions.sellEntryAction(scope, box.entry.id, form({ ...sale, quantity: '1', salePrice: '1,234' }))).toMatchObject({ ok: false, code: 'INVALID_SALE_PRICE', field: 'salePrice' });
  expect(await actions.sellEntryAction(scope, box.entry.id, form({ ...sale, quantity: '4' }))).toMatchObject({ ok: false, code: 'INVALID_QUANTITY', field: 'quantity' });
  const sold = await actions.sellEntryAction(scope, box.entry.id, form({ ...sale, quantity: '1' }));
  if (!sold.ok) throw new Error(sold.code);
  const rows = () => rt.db.select().from(collectionEntry).all().map(r => [r.status, r.quantity, r.saleMinor, r.saleFeesMinor, r.salePlatform]).sort();
  expect(rows()).toEqual([['active', 2, null, null, null], ['sold', 1, 1250, 100, 'Synthetic']]);
  expect(await actions.updateSaleAction(scope, sold.data.id, form({ ...sale, salePrice: '15', saleFees: '', salePlatform: 'eBay' }))).toEqual({ ok: true, data: {} });
  expect(rows()).toEqual([['active', 2, null, null, null], ['sold', 1, 1500, null, 'eBay']]);
  expect(await actions.unsellEntryAction(scope, sold.data.id)).toEqual({ ok: true, data: { id: box.entry.id } });
  expect(rows()).toEqual([['active', 3, null, null, null]]);
});

// Spec Bestellt §2: „Eingetroffen“ über userAction mit Kontokennung; die Stückzahl kommt aus dem Formular.
test('arrived action needs a session and the own scope; it takes part and then the rest of the entry', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const rt = await startTestRuntime({ dir: tmp(), env: { REGISTRATION_OPEN: 'true' }, cleanup });
  rt.db.update(catalogGame).set({ enabled: true }).where(eq(catalogGame.id, 'demo-game')).run();
  const { user } = await signUpServer(validBody('arrive@example.test'));
  const ctx = { userId: user.id, role: 'admin' as const };
  const own = await createOwnProduct(ctx, { gameId: 'demo-game', kind: 'sealed', name: 'Synthetic Box', category: 'booster', languages: ['en'] });
  const made = await addEntry(ctx, { ownProductId: own.ownProduct.id, quantity: 3, language: 'en', condition: 'sealed', purchaseMinor: 100 }, { ordered: true }); if (!('entry' in made)) throw new Error('made');
  const { arriveEntryAction } = await import('./collection-actions');
  const form = (quantity?: string) => { const data = new FormData(); if (quantity !== undefined) data.set('quantity', quantity); return data; };
  const scope = await formScope(user.id);
  expect(await arriveEntryAction(scope, made.entry.id, form('1'))).toEqual({ ok: false, code: 'UNAUTHORIZED' });
  request.headers = cookieHeaders((await signInServer({ email: 'arrive@example.test', password: TEST_PASSWORD })).headers);
  expect(await arriveEntryAction('other-scope', made.entry.id, form('1'))).toEqual({ ok: false, code: 'ACCOUNT_CHANGED' });
  expect(await arriveEntryAction(scope, made.entry.id, form('x'))).toMatchObject({ ok: false, code: 'INVALID_QUANTITY', field: 'quantity' });
  expect(await arriveEntryAction(scope, made.entry.id, form('1'))).toMatchObject({ ok: true });
  expect(rt.db.select().from(collectionEntry).where(eq(collectionEntry.id, made.entry.id)).get()).toMatchObject({ status: 'ordered', quantity: 2 });
  expect(await arriveEntryAction(scope, made.entry.id, form('2'))).toMatchObject({ ok: true });
  expect(rt.db.select().from(collectionEntry).where(eq(collectionEntry.userId, user.id)).all().map(e => [e.status, e.quantity])).toEqual([['active', 3]]);
});
