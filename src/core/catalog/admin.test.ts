import * as worker from './worker-client';
import { afterEach, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { startTestRuntime } from '../../../tests/helpers/auth';
import { moduleFixture, setRecord, card } from '../../../tests/helpers/catalog';
import { applyBatch, createApplyRun } from './apply';
import { approveCandidate, completeCandidate, rejectCandidate, setGameEnabled, listCandidates, listGames } from './admin';
import { findCard, searchItems, listSets, getItem } from './read';
import { catalogCandidate } from '../db/schema/catalog';
const tmp = useTmpDir(); const cleanup = useCleanup(); const admin = { userId: 'admin', role: 'admin' as const };
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
async function setup() {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const rt = await startTestRuntime({ dir: tmp(), cleanup });
  rt.db.$client.prepare("INSERT INTO user(id,name,email,email_verified,created_at,updated_at,role,country,locale) VALUES ('admin','Admin','admin@example.test',0,1,1,'admin','DE','de')").run();
  return rt;
}
test('only current admins may toggle games and change candidates', async () => {
  await setup(); const gameId = moduleFixture.manifest.id;
  await expect(setGameEnabled({ userId: 'admin', role: 'user' }, gameId, true)).rejects.toMatchObject({ status: 'FORBIDDEN' });
  expect((await listGames(admin)).find(g => g.id === gameId)!.enabled).toBe(false);
  await setGameEnabled(admin, gameId, true); expect((await listGames(admin)).find(g => g.id === gameId)!.enabled).toBe(true);
  await expect(setGameEnabled(admin, 'missing', true)).rejects.toMatchObject({ status: 'NOT_FOUND' });
});
test('candidate requires valid completion before approval, duplicate never overwrites, rejection persists', async () => {
  const { db } = await setup(); const gameId = moduleFixture.manifest.id;
  const run = createApplyRun(moduleFixture, { now: new Date() });
  applyBatch(db, run, [card({ setKey: { source: 'demo-source', externalId: 'unknown' } }), setRecord]);
  const candidate = (await listCandidates(admin))[0];
  await expect(approveCandidate(admin, candidate.id)).rejects.toThrow(/Set fehlt/);
  await setGameEnabled(admin, gameId, true);
  const setId = (await listSets(gameId))[0].id;
  await completeCandidate(admin, candidate.id, { setId });
  const approved = await approveCandidate(admin, candidate.id); expect(approved.itemId).toMatch(/^l_/);
  expect(db.select().from(catalogCandidate).where(eq(catalogCandidate.id, candidate.id)).get()?.status).toBe('approved');
  applyBatch(db, run, [card({ nameEn: 'Duplicate', sourceKeys: [{ source: 'demo-source', externalId: 'other' }], priceKeys: [] })]);
  const duplicate = (await listCandidates(admin, { status: 'open' }))[0];
  await expect(approveCandidate(admin, duplicate.id)).rejects.toMatchObject({ status: 'CONFLICT' });
  await rejectCandidate(admin, duplicate.id); expect((await listCandidates(admin, { status: 'rejected' }))).toHaveLength(1);
  await expect(completeCandidate(admin, duplicate.id, { number: '2' })).rejects.toMatchObject({ status: 'CONFLICT' });
});
test('reads normalize names and prefixed numbers and hide disabled games', async () => {
  const { db } = await setup(); const gameId = moduleFixture.manifest.id;
  applyBatch(db, createApplyRun(moduleFixture, { now: new Date() }), [setRecord, card()]);
  expect(await searchItems(gameId, 'uberraschung')).toEqual([]);
  await setGameEnabled(admin, gameId, true);
  const found = await searchItems(gameId, 'uberraschung'); expect(found).toHaveLength(1);
  expect(await findCard(gameId, 'demo-set', ' tg29 ')).toMatchObject({ id: found[0].id, number: 'TG29' });
  expect(await getItem(found[0].id)).toMatchObject({ nameDe: 'Überraschung' });
  await setGameEnabled(admin, gameId, false); expect(await getItem(found[0].id)).toBeNull();
});

test('approval lists all missing features together', async () => {
  const { db } = await setup(); const run = createApplyRun(moduleFixture, { now: new Date() });
  applyBatch(db, run, [card({ number: '', variants: [] })]);
  const row = (await listCandidates(admin))[0];
  await expect(approveCandidate(admin, row.id)).rejects.toThrow(/Set fehlt.*Nummer fehlt.*Variante fehlt/);
});

test('enabling returns before package worker finishes', async () => {
  const rt = await setup(); let release!: () => void;
  const waiting = new Promise<void>(r => { release = r; });
  vi.spyOn(worker, 'runPackageInWorker').mockImplementation(async games => { await waiting; return { games, version: '20261020.1' }; });
  try {
    await setGameEnabled(admin, moduleFixture.manifest.id, true);
    expect((await listGames(admin)).find(g => g.id === moduleFixture.manifest.id)?.enabled).toBe(true);
    // Der Paketlauf startet über die gemeinsame Worker-Queue (Plan Preise T3.1) einige Mikrotasks später, endet aber erst nach release().
    await vi.waitFor(() => expect(worker.runPackageInWorker).toHaveBeenCalled());
  } finally { release(); await rt.scheduler.idle(); }
});
