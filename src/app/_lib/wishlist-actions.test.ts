import { signUpConfirmed as signUpServer } from '../../../tests/helpers/auth';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cookieHeaders, startTestRuntime, TEST_PASSWORD, validBody } from '../../../tests/helpers/auth';
import { applyBatch, createApplyRun } from '../../core/catalog/apply';
import { moduleFixture, setRecord, card } from '../../../tests/helpers/catalog';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { formScope } from '../../core/auth/form-scope';
import { signInServer } from '../../core/auth/policy';
import { catalogGame, catalogItem } from '../../core/db/schema/catalog';
import { wishlistItem } from '../../core/db/schema/collection';

// Spec Wunschliste §5: alle Aktionen über userAction mit Kontokennung, Fehler als Code.
const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock('next/headers', () => ({ headers: async () => request.headers }));
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
const actions = await import('./wishlist-actions');
const tmp = useTmpDir(); const cleanup = useCleanup();
beforeEach(() => { request.headers = new Headers(); });
afterEach(() => { vi.unstubAllEnvs(); });

test('wishlist actions need a session and the own scope; they toggle, edit, remove and add the missing cards', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const rt = await startTestRuntime({ dir: tmp(), env: { REGISTRATION_OPEN: 'true' }, cleanup });
  rt.db.update(catalogGame).set({ enabled: true }).where(eq(catalogGame.id, 'demo-game')).run();
  applyBatch(rt.db, createApplyRun(moduleFixture, { now: new Date('2026-09-01T12:00:00Z') }), [setRecord, card()]);
  const item = rt.db.select().from(catalogItem).get()!;
  const { user } = await signUpServer(validBody('a@example.test'));
  expect(await actions.toggleWishAction('none', item.id)).toEqual({ ok: false, code: 'UNAUTHORIZED' });
  const { headers } = await signInServer({ email: 'a@example.test', password: TEST_PASSWORD });
  request.headers = cookieHeaders(headers);
  const scope = await formScope(user.id);
  expect(await actions.toggleWishAction('other', item.id)).toEqual({ ok: false, code: 'ACCOUNT_CHANGED' });
  expect(await actions.toggleWishAction(scope, item.id)).toEqual({ ok: true, data: { wished: true } });
  const wish = rt.db.select().from(wishlistItem).get()!;
  const form = new FormData(); form.set('variant', 'plain'); form.set('language', ''); form.set('note', 'Synthetic');
  expect(await actions.updateWishAction(scope, wish.id, form)).toEqual({ ok: true, data: {} });
  expect(rt.db.select().from(wishlistItem).get()).toMatchObject({ variant: 'plain', language: null, note: 'Synthetic' });
  form.set('note', 'x'.repeat(201));
  expect(await actions.updateWishAction(scope, wish.id, form)).toMatchObject({ ok: false, code: 'INVALID_WISH_NOTE', field: 'note' });
  // Zielpreis (Spec Preis-Hinweise §2): Betrag leer heißt „keiner“, sonst braucht er eine Währung; ohne Auswahl gilt die Hauptwährung.
  form.set('note', 'Synthetic'); form.set('targetPrice', '12,50');
  expect(await actions.updateWishAction(scope, wish.id, form)).toEqual({ ok: true, data: {} });
  expect(rt.db.select().from(wishlistItem).get()).toMatchObject({ targetMinor: 1250, targetCurrency: 'EUR' });
  form.set('targetCurrency', 'XXX');
  expect(await actions.updateWishAction(scope, wish.id, form)).toMatchObject({ ok: false, code: 'INVALID_CURRENCY' });
  form.delete('targetCurrency');
  for (const bad of ['abc', '0', '100000,01']) { form.set('targetPrice', bad); expect(await actions.updateWishAction(scope, wish.id, form)).toMatchObject({ ok: false, code: 'INVALID_TARGET', field: 'targetPrice' }); }
  expect(rt.db.select().from(wishlistItem).get()).toMatchObject({ targetMinor: 1250, targetCurrency: 'EUR' });
  form.delete('targetPrice');
  expect(await actions.updateWishAction(scope, wish.id, form)).toEqual({ ok: true, data: {} });
  expect(rt.db.select().from(wishlistItem).get()).toMatchObject({ targetMinor: 1250, targetCurrency: 'EUR' });
  form.set('targetPrice', ' ');
  expect(await actions.updateWishAction(scope, wish.id, form)).toEqual({ ok: true, data: {} });
  expect(rt.db.select().from(wishlistItem).get()).toMatchObject({ targetMinor: null, targetCurrency: null });
  expect(await actions.removeWishAction(scope, wish.id)).toEqual({ ok: true, data: {} });
  expect(await actions.removeWishAction(scope, wish.id)).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  expect(await actions.addMissingToWishlistAction(scope, { gameId: 'demo-game', setId: item.setId!, master: false })).toEqual({ ok: true, data: { added: 1, capped: 0 } });
});
