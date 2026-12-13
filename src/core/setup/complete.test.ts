import { signUpConfirmed as signUpServer } from '../../../tests/helpers/auth';
import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { startTestRuntime, validBody } from '../../../tests/helpers/auth';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { accountProfile } from '../auth/profile';
import { isRegistrationOpen } from '../auth/policy';
import * as workers from '../catalog/worker-client';
import { catalogGame } from '../db/schema/catalog';
import { instanceMeta } from '../db/schema/meta';
import { changePriceProfile } from '../pricing/admin';
import { priceProfile } from '../pricing/visibility';
import { imagesEnabled } from '../images/settings';
import { confirmationSettings, setSourceEnabled } from '../settings';
import { accountCurrencies } from '../pricing/currency';
import { completeSetup, confirmPriceProfile, retrySetupBootstrap, type SetupChoices } from './complete';
import { setupStatus } from './state';

// Plan Preise T3.3 (Spec §6): Abschluss der Ersteinrichtung in einer BEGIN-IMMEDIATE-Transaktion, Bootstrap, Verwaltung.
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.restoreAllMocks());
async function setup() {
  const runtime = await startTestRuntime({ dir: tmp(), cleanup, env: { REGISTRATION_OPEN: 'true', CATALOG_PACKAGE: 'off' } });
  const admin = await signUpServer(validBody('admin@example.test')); const user = await signUpServer(validBody('user@example.test'));
  const games = runtime.db.select().from(catalogGame).orderBy(catalogGame.id).all().map(g => g.id);
  return { runtime, games, admin: { userId: admin.user.id, role: 'admin' as const }, user: { userId: user.user.id, role: 'user' as const } };
}
function workersOk() {
  return {
    sync: vi.spyOn(workers, 'runSyncInWorker').mockResolvedValue({} as never),
    prices: vi.spyOn(workers, 'runPricesInWorker').mockResolvedValue({ migration: null, games: [], snapshot: {} }),
  };
}
const choices = (games: string[]): SetupChoices => ({ language: 'en', country: 'AT', games, profile: 'collector', registrationOpen: false, confirmMinAgeDays: 3, confirmMinEntries: 2 });
const meta = (db: Parameters<typeof setupStatus>[0], key: string) => db.select().from(instanceMeta).where(eq(instanceMeta.key, key)).get()?.value;

test('completion stores every choice with the marker and a pending bootstrap, then the chain runs to done', async () => {
  const { runtime, games, admin } = await setup(); const { db } = runtime; const w = workersOk();
  const [first] = games;
  const done = await completeSetup(admin, choices([first]));
  expect(done.completedAt).toBe(setupStatus(db).completedAt);
  expect(priceProfile(db)).toBe('collector');
  expect(db.select().from(catalogGame).all().filter(g => g.enabled).map(g => g.id)).toEqual([first]);
  expect(await accountProfile(admin)).toEqual({ country: 'AT', language: 'en' });
  expect(await isRegistrationOpen(db, runtime.config)).toBe(false);
  expect(confirmationSettings(db)).toEqual({ confirmMinAgeDays: 3, confirmMinEntries: 2 });
  expect(imagesEnabled(db)).toBe(false);
  expect(['pending', 'running', 'done']).toContain(setupStatus(db).bootstrap);
  await vi.waitFor(() => expect(setupStatus(db).bootstrap).toBe('done'));
  expect(w.sync).toHaveBeenCalledWith(first, expect.anything(), expect.any(Number)); expect(w.prices).toHaveBeenCalled();
});

// Spec Bilder B2: Wahl „Bilder anzeigen“ im Schritt Spiele/Preise; ohne Wahl bleiben Bilder aus.
test('the images choice is stored with the setup', async () => {
  const { runtime, games, admin } = await setup(); workersOk();
  await completeSetup(admin, { ...choices([games[0]]), images: true });
  expect(imagesEnabled(runtime.db)).toBe(true);
  await runtime.scheduler.idle();
});

test('a second or parallel completion gets SETUP_DONE and changes nothing', async () => {
  const { runtime, games, admin } = await setup(); workersOk();
  const results = await Promise.allSettled([completeSetup(admin, choices([games[0]])), completeSetup(admin, { ...choices([games[1]]), profile: 'pro' })]);
  expect(results.map(r => r.status).sort()).toEqual(['fulfilled', 'rejected']);
  expect(results.find(r => r.status === 'rejected')).toMatchObject({ reason: { body: { code: 'SETUP_DONE' } } });
  expect(priceProfile(runtime.db)).toBe('collector');
  await expect(completeSetup(admin, null)).rejects.toMatchObject({ statusCode: 409, body: { code: 'SETUP_DONE' } });
  expect(runtime.db.select().from(catalogGame).all().filter(g => g.enabled).map(g => g.id)).toEqual([games[0]]);
  await runtime.scheduler.idle();
});

test('cancel (null) sets only the marker with the standards', async () => {
  const { runtime, admin } = await setup(); workersOk(); const { db } = runtime;
  await completeSetup(admin, null);
  expect(setupStatus(db).completedAt).not.toBeNull(); expect(priceProfile(db)).toBe('hobby');
  expect(db.select().from(catalogGame).all().some(g => g.enabled)).toBe(false);
  expect(imagesEnabled(db)).toBe(false);
  await vi.waitFor(() => expect(setupStatus(db).bootstrap).toBe('done'));
});

test('only admins complete; invalid choices write nothing', async () => {
  const { runtime, games, admin, user } = await setup(); const { db } = runtime;
  await expect(completeSetup(user, choices(games))).rejects.toMatchObject({ body: { code: 'FORBIDDEN' } });
  for (const [patch, code] of [
    [{ profile: 'gold' }, 'BAD_REQUEST'], [{ games: ['nope'] }, 'UNKNOWN_GAME'], [{ games: [games[0], games[0]] }, 'BAD_REQUEST'],
    [{ country: 'XX' }, 'INVALID_COUNTRY'], [{ language: 'fr' }, 'INVALID_LANGUAGE'], [{ registrationOpen: 'yes' }, 'BAD_REQUEST'],
    [{ confirmMinAgeDays: -1 }, 'INVALID_NUMBER'], [{ confirmMinEntries: 1.5 }, 'INVALID_NUMBER'],
  ] as const) await expect(completeSetup(admin, { ...choices(games), ...patch } as unknown as SetupChoices)).rejects.toMatchObject({ body: { code } });
  expect(setupStatus(db)).toEqual({ completedAt: null, bootstrap: null, error: null, profileNotice: false });
  expect(priceProfile(db)).toBe('hobby'); expect(db.select().from(catalogGame).all().some(g => g.enabled)).toBe(false);
});

test('retry: only admins, only a failed or open bootstrap; it starts the chain again', async () => {
  const { runtime, games, admin, user } = await setup(); const { db } = runtime; const w = workersOk();
  await expect(retrySetupBootstrap(admin)).rejects.toMatchObject({ body: { code: 'CONFLICT' } });
  w.prices.mockResolvedValueOnce({ migration: null, games: [{ gameId: games[0], sources: { x: { status: 'error', error: 'HTTP 500' } } }], snapshot: {} });
  await completeSetup(admin, choices([games[0]]));
  await vi.waitFor(() => expect(setupStatus(db).bootstrap).toBe('failed'));
  await expect(retrySetupBootstrap(user)).rejects.toMatchObject({ body: { code: 'FORBIDDEN' } });
  expect(await retrySetupBootstrap(admin)).toEqual({});
  await vi.waitFor(() => expect(setupStatus(db)).toMatchObject({ bootstrap: 'done', error: null }));
  await expect(retrySetupBootstrap(admin)).rejects.toMatchObject({ body: { code: 'CONFLICT' } });
});

test('profile notice of existing instances: confirming or changing the profile clears it, only for admins', async () => {
  const { runtime, admin, user } = await setup(); const { db } = runtime;
  const notice = () => db.insert(instanceMeta).values({ key: 'setup_profile_notice', value: '1' }).onConflictDoNothing().run();
  notice(); expect(setupStatus(db).profileNotice).toBe(true);
  await expect(confirmPriceProfile(user)).rejects.toMatchObject({ body: { code: 'FORBIDDEN' } });
  await confirmPriceProfile(admin); expect(setupStatus(db).profileNotice).toBe(false); expect(meta(db, 'setup_profile_notice')).toBeUndefined();
  notice(); await changePriceProfile(admin, 'collector', { prune: false }); expect(setupStatus(db).profileNotice).toBe(false);
});

// Plan Preise T4.4 (Spec §6, §7.7): Schritt 1 wählt die Währung des Admin-Kontos; USD nur, wenn TCGCSV an ist und ein gewähltes
// Spiel USD-Preise hat. Ohne Wahl gilt die Vorbelegung nach Land.
test('setup step 1 stores the account currencies; an unavailable currency fails and changes nothing', async () => {
  const { runtime, admin } = await setup(); const { db } = runtime; workersOk();
  await expect(completeSetup(admin, { ...choices(['magic']), currencies: ['USD'] })).rejects.toMatchObject({ body: { code: 'INVALID_CURRENCY' } });
  expect(setupStatus(db).completedAt).toBeNull();
  await setSourceEnabled(admin, 'tcgcsv', true);
  await expect(completeSetup(admin, { ...choices(['one-piece']), currencies: ['EUR', 'USD'] })).rejects.toMatchObject({ body: { code: 'INVALID_CURRENCY' } });
  await completeSetup(admin, { ...choices(['magic']), currencies: ['USD', 'EUR'] });
  expect(await accountCurrencies(admin)).toEqual(['USD', 'EUR']);
});
