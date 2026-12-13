import { signUpConfirmed as signUpServer } from '../../../tests/helpers/auth';
import { existsSync } from 'node:fs';
import { beforeAll, expect, test } from 'vitest';
import { startTestRuntime, validBody } from '../../../tests/helpers/auth';
import { BUILD_WORKER_MS, buildTestWorker, testWorkerDir } from '../../../tests/helpers/catalog-worker';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';

import { openPriceFileWrite, priceFileBytes, priceFilePath, pricesDirFor, quarantinePriceFile } from '../db/prices/file';
import { priceFiles } from '../db/prices/files';
import { catalogGame } from '../db/schema/catalog';
import { adminPriceFiles, changePriceProfile, deleteGamePrices, previewPriceProfile } from './admin';
import { beginImport } from './store/import';
import { priceProfile } from './visibility';
import { setMigrationBlocked } from './store/markers';
import { runPricesInWorker } from '../catalog/worker-client';
const tmp = useTmpDir(); const cleanup = useCleanup();
beforeAll(buildTestWorker, BUILD_WORKER_MS);

async function setup() {
  const runtime = await startTestRuntime({ dir: tmp(), cleanup, env: { WORKER_DIR: testWorkerDir, REGISTRATION_OPEN: 'true' } });
  const admin = await signUpServer(validBody('admin@example.test')); const user = await signUpServer(validBody('user@example.test'));
  const [gameId] = runtime.db.select().from(catalogGame).orderBy(catalogGame.id).all().map(g => g.id);
  return { runtime, gameId, dir: pricesDirFor(runtime.db), admin: { userId: admin.user.id, role: 'admin' as const }, user: { userId: user.user.id, role: 'user' as const } };
}

test('admin overview lists price files with size, a blocked move and the latest quarantine; users are refused', async () => {
  const { runtime, gameId, dir, admin, user } = await setup();
  expect(await adminPriceFiles(admin)).toEqual({ games: [], blocked: null });
  const at = new Date('2026-10-21T05:00:00Z'); openPriceFileWrite(dir, gameId).close();
  const moved = quarantinePriceFile(dir, gameId, at); openPriceFileWrite(dir, gameId, { quarantined: { at: at.toISOString(), file: moved } }).close();
  setMigrationBlocked(runtime.db, { gameId, neededBytes: 2_000_000, freeBytes: 1_000, at: at.toISOString() });
  const overview = await adminPriceFiles(admin);
  expect(overview.blocked).toEqual({ gameId, neededBytes: 2_000_000, freeBytes: 1_000, at: at.toISOString() });
  expect(overview.games).toEqual([{ gameId, bytes: expect.any(Number), quarantine: { at: at.toISOString(), file: `quarantine/${gameId}-2026-10-21T05-00-00-000Z.sqlite` } }]);
  expect(overview.games[0].bytes).toBeGreaterThan(0);
  await expect(adminPriceFiles(user)).rejects.toMatchObject({ body: { code: 'FORBIDDEN' } });
});

test('deleting price data runs in the worker: the app closes its connection, the file with WAL and SHM is gone', async () => {
  const { gameId, dir, admin, user } = await setup();
  openPriceFileWrite(dir, gameId).close(); const reader = priceFiles(dir).read(gameId)!;
  await expect(deleteGamePrices(user, gameId)).rejects.toMatchObject({ body: { code: 'FORBIDDEN' } });
  expect(existsSync(priceFilePath(dir, gameId))).toBe(true);
  await expect(deleteGamePrices(admin, 'no-such-game')).rejects.toMatchObject({ body: { code: 'NOT_FOUND' } });
  expect((await deleteGamePrices(admin, gameId)).bytes).toBeGreaterThan(0);
  expect(reader.open).toBe(false);
  for (const suffix of ['', '-wal', '-shm']) expect(existsSync(priceFilePath(dir, gameId) + suffix)).toBe(false);
  expect(priceFiles(dir).released(gameId)).toBe(false);
  expect((await adminPriceFiles(admin)).games).toEqual([]);
}, 20_000);

test('profile change: upward without question, downward with the size outside the new scope; prune runs in the worker', async () => {
  const { runtime, gameId, dir, admin, user } = await setup();
  // Eine Preisdatei mit Reihen, die kein Bestand braucht (alles außerhalb von Hobby).
  const file = openPriceFileWrite(dir, gameId);
  const job = beginImport(file, { source: 'cardmarket', scope: Array.from({ length: 2000 }, (_, n) => ({ externalId: String(n), field: 'trend' })) });
  for (let n = 0; n < 2000; n++) job.add(String(n), { trend: 1 + n / 100 });
  job.commit({ day: '2026-10-21', now: new Date('2026-10-21T06:00:00Z'), dataCreatedAt: null }); file.close();
  await expect(previewPriceProfile(user, 'pro')).rejects.toMatchObject({ body: { code: 'FORBIDDEN' } });
  await expect(changePriceProfile(user, 'pro', { prune: false })).rejects.toMatchObject({ body: { code: 'FORBIDDEN' } });
  expect(await previewPriceProfile(admin, 'pro')).toEqual({ from: 'hobby', to: 'pro', down: false, bytes: 0 });
  expect(await changePriceProfile(admin, 'pro', { prune: false })).toEqual({ profile: 'pro', bytes: null });
  expect(priceProfile(runtime.db)).toBe('pro');
  const preview = await previewPriceProfile(admin, 'hobby');
  expect(preview).toMatchObject({ from: 'pro', to: 'hobby', down: true }); expect(preview.bytes).toBeGreaterThan(0);
  // Ohne Bestätigung bleibt alles stehen.
  const size = priceFileBytes(dir, gameId)!;
  await changePriceProfile(admin, 'collector', { prune: false });
  expect(priceFileBytes(dir, gameId)).toBe(size);
  const reader = priceFiles(dir).read(gameId)!;
  const pruned = await changePriceProfile(admin, 'hobby', { prune: true });
  expect(pruned.profile).toBe('hobby'); expect(pruned.bytes).toBeGreaterThan(0);
  expect(reader.open).toBe(false); expect(priceFiles(dir).released(gameId)).toBe(false);
  expect(priceFileBytes(dir, gameId)).toBe(size - pruned.bytes!);
  expect((await previewPriceProfile(admin, 'hobby')).bytes).toBe(0);
}, 20_000);

// #94: Eine abgelaufene Gesamtfrist beendet den Preis-Lauf im Worker mit `DEADLINE`, nicht als interner Fehler.
test('a price run past its deadline ends in the worker with DEADLINE', async () => {
  await setup();
  await expect(runPricesInWorker(undefined, new AbortController().signal, Date.now() - 1)).rejects.toMatchObject({ code: 'DEADLINE' });
}, 20_000);
