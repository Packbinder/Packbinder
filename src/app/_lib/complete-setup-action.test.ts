import { signUpConfirmed as signUpServer } from '../../../tests/helpers/auth';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cookieHeaders, startTestRuntime, validBody } from '../../../tests/helpers/auth';
import { useTmpDir } from '../../../tests/helpers/tmp';
import { formScope } from '../../core/auth/form-scope';
import { signInServer } from '../../core/auth/policy';
import * as workers from '../../core/catalog/worker-client';
import { catalogGame } from '../../core/db/schema/catalog';
import type { Db } from '../../core/db/client';
import { priceProfile } from '../../core/pricing/visibility';
import { setupStatus } from '../../core/setup/state';

// Plan Preise T3.2 (Spec §6): die adminAction um completeSetup — nur Admin, Kontokennung, SETUP_DONE → Code, Abbruch mit Standards.
vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock('next/headers', () => ({ headers: async () => request.headers }));
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
const actions = await import('./admin-actions');

const tmp = useTmpDir();
const cleanups: (() => unknown)[] = [];
const done = (db: Db) => vi.waitFor(() => expect(setupStatus(db).bootstrap).toBe('done'));
beforeEach(() => { request.headers = new Headers(); });
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
  vi.restoreAllMocks();
});
function workersOk() {
  return {
    sync: vi.spyOn(workers, 'runSyncInWorker').mockResolvedValue({} as never),
    prices: vi.spyOn(workers, 'runPricesInWorker').mockResolvedValue({ migration: null, games: [], snapshot: {} }),
  };
}
const form = (entries: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(entries)) f.append(k, v); return f; };
const valid = { language: 'de', country: 'DE', games: 'demo-game', profile: 'hobby', registrationOpen: 'true', confirmMinAgeDays: '7', confirmMinEntries: '3' };

test('only admins complete the setup; invalid choices are rejected', async () => {
  const rt = await startTestRuntime({ dir: tmp(), env: { REGISTRATION_OPEN: 'true', CATALOG_PACKAGE: 'off' }, cleanup: fn => cleanups.push(fn) });
  const admin = await signUpServer(validBody('admin@example.test'));
  const user = await signUpServer(validBody('user@example.test'));
  workersOk();
  // Nutzer mit passender Kontokennung: FORBIDDEN, nichts wird geändert.
  const userScope = await formScope(user.user.id);
  request.headers = cookieHeaders((await signInServer({ email: 'user@example.test', password: validBody('x@y.z').password })).headers);
  expect(await actions.completeSetupAction(userScope, form(valid))).toEqual({ ok: false, code: 'FORBIDDEN' });
  expect(setupStatus(rt.db).completedAt).toBeNull();
  // Ohne Sitzung: UNAUTHORIZED.
  request.headers = new Headers();
  expect(await actions.completeSetupAction('x', form({}))).toEqual({ ok: false, code: 'UNAUTHORIZED' });
  // Admin: ungültige Zahlen, Profile und Spiele werden abgelehnt; gültig mit einem Spiel (demo-game im Test).
  const scope = await formScope(admin.user.id);
  request.headers = cookieHeaders((await signInServer({ email: 'admin@example.test', password: validBody('x@y.z').password })).headers);
  expect(await actions.completeSetupAction(scope, form({ ...valid, profile: 'gold' }))).toMatchObject({ ok: false, code: 'BAD_REQUEST' });
  expect(await actions.completeSetupAction(scope, form({ ...valid, confirmMinAgeDays: '-1' }))).toMatchObject({ ok: false, code: 'INVALID_NUMBER' });
  expect(await actions.completeSetupAction(scope, form({ ...valid, games: 'unkannt' }))).toMatchObject({ ok: false, code: 'UNKNOWN_GAME' });
  // Je Spiel ein Wert `games`; dasselbe Spiel zweimal ist ungültig.
  const twice = form(valid); twice.append('games', 'demo-game');
  expect(await actions.completeSetupAction(scope, twice)).toMatchObject({ ok: false, code: 'BAD_REQUEST' });
  expect(await actions.completeSetupAction(scope, form(valid))).toEqual({ ok: true, data: expect.objectContaining({ completedAt: expect.any(String) }) });
  expect(setupStatus(rt.db).completedAt).not.toBeNull();
  expect(priceProfile(rt.db)).toBe('hobby');
  expect(rt.db.select().from(catalogGame).where(eq(catalogGame.enabled, true)).all().map(g => g.id)).toEqual(['demo-game']);
  await done(rt.db);
});

test('a second completion gets SETUP_DONE and changes nothing', async () => {
  const rt = await startTestRuntime({ dir: tmp(), env: { CATALOG_PACKAGE: 'off' }, cleanup: fn => cleanups.push(fn) });
  const admin = await signUpServer(validBody('admin@example.test'));
  workersOk();
  const scope = await formScope(admin.user.id);
  request.headers = cookieHeaders((await signInServer({ email: 'admin@example.test', password: validBody('x@y.z').password })).headers);
  await actions.completeSetupAction(scope, form({ language: 'en', country: 'AT', games: 'demo-game', profile: 'collector', registrationOpen: 'false', confirmMinAgeDays: '3', confirmMinEntries: '2' }));
  expect(await actions.completeSetupAction(scope, form({ language: 'de', country: 'DE', games: 'demo-game', profile: 'pro', registrationOpen: 'true', confirmMinAgeDays: '1', confirmMinEntries: '1' }))).toMatchObject({ ok: false, code: 'SETUP_DONE' });
  expect(priceProfile(rt.db)).toBe('collector');
  await done(rt.db);
});

test('cancel (leere Wahl) sets only the marker with the standards', async () => {
  const rt = await startTestRuntime({ dir: tmp(), env: { CATALOG_PACKAGE: 'off' }, cleanup: fn => cleanups.push(fn) });
  const admin = await signUpServer(validBody('admin@example.test'));
  workersOk();
  const scope = await formScope(admin.user.id);
  request.headers = cookieHeaders((await signInServer({ email: 'admin@example.test', password: validBody('x@y.z').password })).headers);
  await actions.completeSetupAction(scope, form({ cancel: '1' }));
  // Abbrechen heißt nur Marker und Bootstrap, alle Einstellungen bleiben bei den Standards.
  expect(setupStatus(rt.db).completedAt).not.toBeNull();
  expect(priceProfile(rt.db)).toBe('hobby');
  expect(rt.db.select().from(catalogGame).where(eq(catalogGame.enabled, true)).all()).toEqual([]);
  await done(rt.db);
});
