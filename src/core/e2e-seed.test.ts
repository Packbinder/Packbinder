import { signUpConfirmed as signUpServer } from '../../tests/helpers/auth';
import { existsSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../tests/helpers/tmp';
import { learnFromProductUrl } from './collection/url-learning';
import { loadConfig } from './config';
import { catalogItem } from './db/schema/catalog';
import { collectionEntry } from './db/schema/collection';
import { E2E_NEW_EMAIL, E2E_SECOND_EMAIL, seedE2ECatalog, seedE2EAccounts } from './e2e-seed';
import { startTestRuntime, TEST_PASSWORD, validBody, ctxOf } from '../../tests/helpers/auth';
import { card, moduleFixture, setRecord } from '../../tests/helpers/catalog';
import { applyBatch, createApplyRun } from './catalog/apply';
import { registrationState, signInServer } from './auth/policy';
import { listUnconfirmed, reviewState } from './collection/confirm';
import { createOwnProduct } from './collection/products';
import { user } from './db/schema/auth';
import { catalogGame } from './db/schema/catalog';
import * as runtime from './runtime';

const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

const url = (slug: string) => `https://www.cardmarket.com/en/Demo/Products/Box-Sets/${slug}`;

async function setup() {
  const dir = tmp(); const c = await collectionDb(dir, cleanup);
  vi.spyOn(runtime, 'getRuntime').mockReturnValue({ db: c.db, config: loadConfig({ DATA_DIR: dir }) } as ReturnType<typeof runtime.getRuntime>);
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => { throw Error('E2E data must never fetch'); });
  return { ...c, dir };
}

test('E2E catalog: a synthetic sealed item and a cached product list let URL learning find catalog, unique and open', async () => {
  const { db, a, dir } = await setup();
  expect(await seedE2ECatalog(db, { games: ['demo-game'], dataDir: dir })).toEqual({ sealed: 2, cards: 60, productLists: 1 });
  const item = db.select().from(catalogItem).where(eq(catalogItem.nameEn, 'Synthetic Demo Box')).get();
  expect(item).toMatchObject({ gameId: 'demo-game', kind: 'sealed', category: 'box_collection', status: 'active' });
  expect(await learnFromProductUrl(a, url('Synthetic-Demo-Box'))).toEqual({ result: 'catalog', itemId: item!.id });
  expect(await learnFromProductUrl(a, url('Synthetic-Demo-Tin'))).toMatchObject({ result: 'own', evidence: 'unique' });
  expect(await learnFromProductUrl(a, url('Unknown-Box'))).toMatchObject({ result: 'own', evidence: 'none' });
  // Idempotent: ein zweiter Start legt nichts doppelt an.
  await seedE2ECatalog(db, { games: ['demo-game'], dataDir: dir });
  expect(db.select().from(catalogItem).where(eq(catalogItem.nameEn, 'Synthetic Demo Box')).all()).toHaveLength(1);
});

test('games without E2E catalog data get nothing', async () => {
  const { db, dir } = await setup();
  expect(await seedE2ECatalog(db, { games: ['unknown-game'], dataDir: dir })).toEqual({ sealed: 0, cards: 0, productLists: 0 });
  expect(existsSync(`${dir}/cache/sources`)).toBe(false);
});

// Nachbesserung PR #38 (low und Kontowechsel): ein zweites, berechtigtes Konto, nur in der E2E-Vorbereitung.
test('E2E accounts: an eligible second one (backdated, five entries) and a new one that may not confirm; registration stays closed', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const rt = await startTestRuntime({ dir: tmp(), env: { PACKBINDER_TEST_MODULES: '1', REGISTRATION_OPEN: 'false' }, cleanup });
  rt.db.update(catalogGame).set({ enabled: true }).where(eq(catalogGame.id, 'demo-game')).run();
  applyBatch(rt.db, createApplyRun(moduleFixture, { now: new Date('2026-09-01T12:00:00Z') }), [setRecord, card()]);
  const opts = { today: '2026-11-02', games: ['demo-game'], password: TEST_PASSWORD };
  expect(await seedE2EAccounts(rt.db, opts)).toBe('waiting');
  const admin = await signUpServer(validBody('admin@example.test'));
  const own = (await createOwnProduct({ ...ctxOf(admin.user), db: rt.db }, { gameId: 'demo-game', kind: 'sealed', name: 'Synthetic own', category: 'booster', languages: ['en'] })).ownProduct;
  expect(await seedE2EAccounts(rt.db, opts)).toBe('created');
  const second = rt.db.select().from(user).where(eq(user.email, E2E_SECOND_EMAIL)).get()!;
  expect(second.role).toBe('user');
  expect(Date.now() - second.createdAt.getTime()).toBeGreaterThan(14 * 86400000);
  const ctx = { userId: second.id, role: 'user' as const };
  expect(rt.db.select().from(collectionEntry).where(eq(collectionEntry.userId, second.id)).all()).toHaveLength(5);
  expect((await reviewState(ctx)).eligible).toBe(true);
  const fresh = rt.db.select().from(user).where(eq(user.email, E2E_NEW_EMAIL)).get()!;
  expect(fresh.role).toBe('user');
  expect((await reviewState({ userId: fresh.id, role: 'user' })).eligible).toBe(false);
  expect((await listUnconfirmed(ctx)).map(row => row.id)).toContain(own.id);
  expect(await registrationState()).toMatchObject({ open: false });
  await expect(signInServer({ email: E2E_SECOND_EMAIL, password: TEST_PASSWORD })).resolves.toBeTruthy();
  expect(await seedE2EAccounts(rt.db, opts)).toBe('done');
  expect(await seedE2EAccounts(rt.db, { ...opts, password: '' })).toBe('done');
});
