import { eq } from 'drizzle-orm';
import { expect, test, vi } from 'vitest';
import { catalogDb, card, moduleFixture, setRecord } from '../../../../tests/helpers/catalog';
import { useCleanup, useTmpDir } from '../../../../tests/helpers/tmp';
import { applyBatch, createApplyRun } from '../../catalog/apply';
import { catalogGame } from '../../db/schema/catalog';
import { runInTransaction } from '../../db/tx';
import { enableE2EGames } from './e2e-seed';

const tmp = useTmpDir(); const cleanup = useCleanup();
const GAME = moduleFixture.manifest.id;

async function setup() {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const db = await catalogDb(tmp(), cleanup);
  applyBatch(db, createApplyRun(moduleFixture, { now: new Date('2026-09-01T12:00:00Z') }), [setRecord, card()]);
  db.update(catalogGame).set({ enabled: false }).where(eq(catalogGame.id, GAME)).run();
  return db;
}

test('enableE2EGames switches on only known games', async () => {
  const db = await setup();
  expect(runInTransaction(db, tx => enableE2EGames(tx, [GAME, 'unknown-game']))).toEqual([GAME]);
  expect(db.select().from(catalogGame).where(eq(catalogGame.id, GAME)).get()?.enabled).toBe(true);
});
