import { setTimeout } from 'node:timers/promises';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { catalogDb, moduleFixture, setRecord, numbered, card } from '../../../tests/helpers/catalog';
import { authRequest, cookieHeaders, setupCodeHeaders, startTestRuntime, validBody } from '../../../tests/helpers/auth';
import { packageRows, testKeys, testPackage } from '../../../tests/helpers/catalog-package';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { syncGame } from './sync';
import { applyBatch, createApplyRun } from './apply';
import { setRole } from '../auth/admin';
import { setGameEnabled } from './admin';
import { itemFieldOrigin } from './fields';
import { canonicalHash } from './records';
import { catalogGame, catalogSet, catalogItem, catalogSetImport, catalogCandidate, catalogPackageState } from '../db/schema/catalog';
import { GET as health } from '../../app/api/health/route';
import { POST } from '../../app/api/admin/catalog/sync/route';
import { SCOPE_HEADER } from '../../app/_lib/scope-header';
import { formScope } from '../auth/form-scope';
import { POST as authPost } from '../../app/api/auth/[...all]/route';
import { BUILD_WORKER_MS, buildTestWorker, expectResponsiveCatalogSync, testWorkerDir } from '../../../tests/helpers/catalog-worker';
import { scaled } from '../../../tests/helpers/time';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
beforeAll(buildTestWorker, BUILD_WORKER_MS);
test('batch pause observes committed bounded transactions with the cancellation signal', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1'); const dir = tmp(); const db = await catalogDb(dir, cleanup);
  const signal = new AbortController().signal; const committed: number[] = [];
  vi.spyOn(moduleFixture, 'load').mockImplementation(async function* () {
    yield setRecord; for (let n = 0; n < 101; n++) yield numbered(n);
    yield { type: 'set-complete', setKey: { source: 'demo-source', externalId: 'set' } };
  });
  const result = await syncGame({ dataDir: dir, gameId: moduleFixture.manifest.id, version: 'test', signal,
    batchSleep: async (ms: number, abort: AbortSignal) => {
      expect(ms).toBe(50); expect(abort).toBe(signal);
      committed.push(db.select().from(catalogItem).all().length);
    },
  });
  expect(result.items.inserted).toBe(101); expect(result.setsCompleted).toBe(1);
  expect(committed).toEqual([0, 100, 101]);
});
test('sync keeps committed batches on a source failure and includes the source name', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1'); const dir = tmp(); const db = await catalogDb(dir, cleanup);
  vi.spyOn(moduleFixture, 'load').mockImplementation(async function* (ctx) {
    yield setRecord; for (let n = 0; n < 1000; n++) yield numbered(n);
    await ctx.fetchJson('demo-source', 'https://example.test/fail');
  });
  await expect(syncGame({ dataDir: dir, gameId: moduleFixture.manifest.id, version: '0.1.0', signal: new AbortController().signal, fetchImpl: (async () => new Response(null, { status: 404 })) as typeof fetch })).rejects.toMatchObject({ code: 'SOURCE_FETCH', sourceId: 'demo-source' });
  expect(db.select().from(catalogItem).all()).toHaveLength(1000);
});
test('built worker leaves health/read responsive, permits M2 writes and drain waits for actual termination', async () => {
  await expectResponsiveCatalogSync(1000, tmp, cleanup);
}, scaled(30_000));
test('sync API denies requests without a session', async () => {
  await startTestRuntime({ dir: tmp(), cleanup, env: { CATALOG_UPDATE: 'false' } });
  const response = await POST(new Request('http://localhost:3000/api/admin/catalog/sync', { method: 'POST', body: JSON.stringify({ gameId: 'unknown' }), headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' } }));
  expect(response.status).toBe(401);
});

test('a large package import keeps health available and a concurrent admin sync returns 409', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const rows = packageRows();
  for (let n = 2; n < 4000; n++) rows.push({ ...structuredClone(rows[1]), id: `01K80000000000000000${String(n + 1000).padStart(6, '0')}`, numberKey: String(n), fields: { ...rows[1].fields, number: { value: String(n), origin: 'demo-source' } }, keys: [{ source: 'demo-source', externalId: `x-${n}`, status: 'active' }] });
  const otherId = '01K80000000000000000000003';
  const pkg = await testPackage(tmp(), { games: { 'demo-game': rows, 'one-piece': [{ id: otherId, kind: 'sealed', keyOnly: false, category: 'display', fields: { nameEn: { value: 'Synthetic Box', origin: 'demo-source' } }, keys: [{ source: 'demo-source', externalId: 'later-box', status: 'active' }], priceKeys: [] }] } });
  const rt = await startTestRuntime({ dir: tmp(), cleanup, env: { CATALOG_UPDATE: 'false', CATALOG_PACKAGE_DIR: pkg, CATALOG_PUBLIC_KEYS: testKeys, WORKER_DIR: testWorkerDir } });
  const signup = await authPost(authRequest('/sign-up/email', { body: validBody('package-worker@example.test'), headers: setupCodeHeaders() }));
  expect(signup.status).toBe(200);
  const admin = { userId: (rt.db.$client.prepare("SELECT id FROM user WHERE role = 'admin'").get() as { id: string }).id, role: 'admin' as const };
  const headers = cookieHeaders(signup.headers); headers.set('content-type', 'application/json'); headers.set('origin', 'http://localhost:3000'); headers.set(SCOPE_HEADER, await formScope(admin.userId));
  expect(rt.db.select().from(catalogPackageState).all()).toEqual([]);
  expect(rt.db.select().from(catalogItem).all()).toEqual([]);
  await setGameEnabled(admin, moduleFixture.manifest.id, true);
  const running = rt.scheduler.idle();
  cleanup(() => rt.scheduler.drain());
  for (let n = 0; n < 1000 && !rt.db.select().from(catalogItem).limit(1).get(); n++) await setTimeout(10);
  expect(rt.db.select().from(catalogItem).limit(1).get()).toBeTruthy();
  let start = performance.now(); expect((await health(new Request('http://localhost:3000/api/health'))).status).toBe(200); const healthMs = performance.now() - start;
  start = performance.now();
  const response = await POST(new Request('http://localhost:3000/api/admin/catalog/sync', { method: 'POST', headers, body: JSON.stringify({ gameId: moduleFixture.manifest.id }) }));
  const conflictMs = performance.now() - start;
  expect(response.status).toBe(409); expect(await response.json()).toEqual({ reason: 'running' });
  const writerStart = performance.now();
  await setRole(admin, admin.userId, 'admin');
  const accountWriterMs = performance.now() - writerStart;
  expect(accountWriterMs).toBeLessThan(scaled(1000));
  expect(healthMs).toBeLessThan(scaled(200)); expect(conflictMs).toBeLessThan(scaled(1000));
  await running;
  expect(rt.db.select().from(catalogItem).all()).toHaveLength(3999);
  expect(rt.db.select().from(catalogPackageState).all()).toMatchObject([{ gameId: 'demo-game', status: 'complete' }]);
  await setGameEnabled(admin, 'one-piece', true); await rt.scheduler.idle();
  expect(rt.db.select().from(catalogItem).where(eq(catalogItem.id, otherId)).get()?.gameId).toBe('one-piece');
  expect(rt.db.select().from(catalogPackageState).where(eq(catalogPackageState.gameId, 'one-piece')).get()?.status).toBe('complete');
  expect(rt.db.select().from(catalogGame).all().every(g => g.lastSyncAt === null)).toBe(true);
  console.info(JSON.stringify({ packageItems: 3999, healthMs, conflictMs, accountWriterMs }));
}, scaled(30_000));

test('failure before the first card batch leaves a persisted partial set for restart', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1'); const dir = tmp(); const db = await catalogDb(dir, cleanup);
  vi.spyOn(moduleFixture, 'load').mockImplementation(async function* (ctx) { yield setRecord; yield numbered(1); await ctx.fetchJson('demo-source', 'https://example.test/fail'); });
  await expect(syncGame({ dataDir: dir, gameId: moduleFixture.manifest.id, version: '0.1.0', signal: new AbortController().signal, fetchImpl: (async () => new Response(null, { status: 404 })) as typeof fetch })).rejects.toMatchObject({ code: 'SOURCE_FETCH' });
  expect(db.select().from(catalogSetImport).get()?.status).toBe('partial');
});
test('runtime start returns under 500ms while a due two-second catalog catch-up runs in background', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1'); vi.stubEnv('PACKBINDER_TEST_CATALOG_DELAY_MS', '2000');
  const dir = tmp(); await catalogDb(dir, cleanup);
  const start = performance.now();
  const rt = await startTestRuntime({ dir, cleanup, env: { WORKER_DIR: testWorkerDir, CATALOG_UPDATE: 'true' } });
  expect(performance.now() - start).toBeLessThan(scaled(500));
  expect((await health(new Request('http://localhost:3000/api/health'))).status).toBe(200);
  await rt.scheduler.idle();
  expect(performance.now() - start).toBeGreaterThanOrEqual(2000);
  expect(rt.db.select().from(catalogItem).all()).toHaveLength(1);
}, scaled(10_000));

test('sync retries old occupied-key candidates before loading sources and approves only admitted records idempotently', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1'); const dir = tmp(); const db = await catalogDb(dir, cleanup);
  const run = createApplyRun(moduleFixture, { now: new Date() }); applyBatch(db, run, [setRecord, card()]);
  const accepted = card({ number: '2', sourceKeys: [{ source: 'demo-source', externalId: 'second' }, { source: 'cardmarket', externalId: '100' }] });
  const duplicate = card({ sourceKeys: [{ source: 'demo-source', externalId: 'unproved' }], priceKeys: [] });
  for (const [id, input] of [['secondary', accepted], ['duplicate', duplicate]] as const) {
    const record = { ...input, origin: itemFieldOrigin(input.origin) };
    db.insert(catalogCandidate).values({ id, gameId: moduleFixture.manifest.id, kind: 'card', record, recordHash: canonicalHash(record), reason: 'Zuordnung belegt', createdAt: 'old' }).run();
  }
  vi.spyOn(moduleFixture, 'load').mockImplementation(async function* () {
    expect(db.select().from(catalogItem).all()).toHaveLength(2);
    expect(db.select().from(catalogCandidate).where(eq(catalogCandidate.id, 'secondary')).get()).toMatchObject({ status: 'approved', reason: 'automatisch nach Regeländerung', decidedAt: expect.any(String), itemId: expect.any(String) });
    // No set or card is delivered again.
  });
  const opts = { dataDir: dir, gameId: moduleFixture.manifest.id, version: 'test', signal: new AbortController().signal };
  expect(await syncGame(opts)).toMatchObject({ items: { inserted: 1 }, candidates: { alreadyOpen: 1 }, ambiguousKeys: [{ source: 'cardmarket', externalId: '100' }] });
  const approved = db.select().from(catalogCandidate).where(eq(catalogCandidate.id, 'secondary')).get();
  expect(db.select().from(catalogCandidate).where(eq(catalogCandidate.id, 'duplicate')).get()).toMatchObject({ status: 'open', reason: 'Dublette', decidedAt: null });
  expect(await syncGame(opts)).toMatchObject({ items: { inserted: 0 }, candidates: { alreadyOpen: 0, created: 0 } });
  expect(db.select().from(catalogCandidate).where(eq(catalogCandidate.id, 'secondary')).get()).toEqual(approved);
  expect(db.select().from(catalogCandidate).where(eq(catalogCandidate.id, 'duplicate')).get()).toMatchObject({ status: 'open', reason: 'Dublette', decidedAt: null });
  expect(db.select().from(catalogItem).all()).toHaveLength(2);
});
// Spec Bilder B1b (Nachladen): ein vollständiges Set mit älterem Stand der Kartendaten gilt dem Loader als unvollständig, bis es
// erneut ganz geladen ist.
test('a complete set with an older details version reads as partial until reloaded', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1'); const dir = tmp(); const db = await catalogDb(dir, cleanup);
  const seen: string[] = [];
  vi.spyOn(moduleFixture, 'load').mockImplementation(async function* (ctx) {
    seen.push((await ctx.known.setState({ source: 'demo-source', externalId: 'set' }))?.status ?? 'none');
    yield setRecord; yield numbered(1); yield { type: 'set-complete', setKey: { source: 'demo-source', externalId: 'set' } };
  });
  const opts = { dataDir: dir, gameId: moduleFixture.manifest.id, version: 'test', signal: new AbortController().signal, batchSleep: async () => {} };
  await syncGame(opts);
  db.update(catalogSetImport).set({ detailsVersion: 0 }).run();
  expect(db.select().from(catalogSetImport).get()?.status).toBe('complete');
  await syncGame(opts); await syncGame(opts);
  expect(seen).toEqual(['none', 'partial', 'complete']);
});
// Nachbesserung #76 (Last): Alte Sets kommen verteilt auf die normalen Läufe nach, die neuesten zuerst. Nachladen und normaler
// Refresh teilen sich ein Budget von zehn Sets je Lauf; so blockiert der Katalog-Lauf die gemeinsame Queue nicht stundenlang.
test('details upgrades and refreshes share one budget of ten sets per run, newest upgrades first, until all are current', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1'); const dir = tmp(); const db = await catalogDb(dir, cleanup);
  const keys = Array.from({ length: 25 }, (_, n) => ({ source: 'demo-source', externalId: `set-${n}` }));
  let reloaded: string[] = [];
  vi.spyOn(moduleFixture, 'load').mockImplementation(async function* (ctx) {
    // Wie die echten Loader: bis zu zehn vollständige Sets zum Auffrischen, dazu Sets, deren Stand nicht vollständig ist.
    const refresh = new Set((await ctx.known.setsToRefresh(10)).map(k => k.externalId));
    for (const [n, key] of keys.entries()) {
      const state = await ctx.known.setState(key);
      yield { ...setRecord, code: `s${n}`, keys: [key], releaseDate: `2000-01-${String(n + 1).padStart(2, '0')}` };
      if (state?.status === 'complete' && !refresh.has(key.externalId)) continue;
      reloaded.push(key.externalId); yield { type: 'set-complete', setKey: key };
    }
  });
  const opts = { dataDir: dir, gameId: moduleFixture.manifest.id, version: 'test', signal: new AbortController().signal, batchSleep: async () => {} };
  await syncGame(opts); expect(reloaded).toHaveLength(25);
  db.update(catalogSetImport).set({ detailsVersion: 0 }).run();
  const runs: string[][] = [];
  for (let run = 0; run < 4; run++) { reloaded = []; await syncGame(opts); runs.push(reloaded); }
  expect(runs.map(r => r.length)).toEqual([10, 10, 10, 10]);
  expect(runs[0]).toEqual(Array.from({ length: 10 }, (_, n) => `set-${24 - n}`).reverse());
  expect(new Set(runs.slice(0, 3).flat()).size).toBe(25);
  expect(db.select().from(catalogSetImport).all().every(s => s.status === 'complete' && s.detailsVersion > 0)).toBe(true);
});
// TCG-1: Bei Magic kostet ein Set einen Abruf, bei Pokémon einen je Karte; das Manifest setzt den Wert je Spiel, ohne Feld bleibt es bei 10.
test('a manifest sets the details upgrades per run: 100 for a set-file game, the refresh rests meanwhile', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1'); const dir = tmp(); const db = await catalogDb(dir, cleanup);
  const manifest = moduleFixture.manifest as { detailsUpgradePerRun?: number };
  manifest.detailsUpgradePerRun = 100; cleanup(() => { delete manifest.detailsUpgradePerRun; });
  const keys = Array.from({ length: 130 }, (_, n) => ({ source: 'demo-source', externalId: `set-${n}` }));
  let reloaded: string[] = [];
  vi.spyOn(moduleFixture, 'load').mockImplementation(async function* (ctx) {
    const refresh = new Set((await ctx.known.setsToRefresh(10)).map(k => k.externalId));
    for (const [n, key] of keys.entries()) {
      const state = await ctx.known.setState(key);
      yield { ...setRecord, code: `s${n}`, keys: [key], releaseDate: `2000-01-01` };
      if (state?.status === 'complete' && !refresh.has(key.externalId)) continue;
      reloaded.push(key.externalId); yield { type: 'set-complete', setKey: key };
    }
  });
  const opts = { dataDir: dir, gameId: moduleFixture.manifest.id, version: 'test', signal: new AbortController().signal, batchSleep: async () => {} };
  await syncGame(opts); expect(reloaded).toHaveLength(130);
  db.update(catalogSetImport).set({ detailsVersion: 0 }).run();
  reloaded = []; await syncGame(opts); expect(reloaded).toHaveLength(100);
  // Im zweiten Lauf fehlen noch 30: Sie verbrauchen das Budget von 10 ganz, kein zusätzliches Auffrischen.
  const first = new Set(reloaded);
  reloaded = []; await syncGame(opts); expect(reloaded).toHaveLength(30);
  expect(reloaded.some(id => first.has(id))).toBe(false);
  // Ohne Feld wieder 10.
  delete manifest.detailsUpgradePerRun;
  db.update(catalogSetImport).set({ detailsVersion: 0 }).run();
  reloaded = []; await syncGame(opts); expect(reloaded).toHaveLength(10);
});

test('new instances load Cyberpunk sets and cards from the recorded netdeck source', async () => {
  const { cyberpunk } = await import('../../../modules/games/cyberpunk/loader');
  const { default: responses } = await import('../../../modules/games/cyberpunk/fixtures/responses.json');
  const { default: recording } = await import('../../../modules/games/cyberpunk/fixtures/recording.json');
  const data = structuredClone(responses);
  for (const p of data['https://downloads.s3.cardmarket.com/productCatalog/productList/products_nonsingles_23.json'].products) p.categoryName = recording.categories[Number(p.categoryName.split(' ').at(-1))];
  const dir = tmp(); const db = await catalogDb(dir, cleanup);
  db.insert(catalogGame).values({ id: cyberpunk.manifest.id, kind: 'full', enabled: true, updatedAt: 'now' }).run();
  const opts = { dataDir: dir, gameId: 'cyberpunk', version: 'test', signal: new AbortController().signal };
  await syncGame({ ...opts, fetchImpl: (async input => {
    const response = (data as Record<string, unknown>)[String(input)];
    if (!response) throw new Error(`Unrecorded URL: ${input}`);
    return Response.json(response);
  }) as typeof fetch });
  expect(db.select().from(catalogSet).where(eq(catalogSet.gameId, 'cyberpunk')).all().length).toBeGreaterThan(0);
  expect(db.select().from(catalogItem).where(eq(catalogItem.gameId, 'cyberpunk')).all().filter(i => i.kind === 'card').length).toBeGreaterThan(0);
});
