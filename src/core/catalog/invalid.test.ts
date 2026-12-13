import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import responses from '../../../modules/games/pokemon/fixtures/responses.json';
import { startTestRuntime } from '../../../tests/helpers/auth';
import { moduleFixture, numbered, setRecord } from '../../../tests/helpers/catalog';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { catalogGame, catalogItem, catalogSetImport } from '../db/schema/catalog';
import { lastRun } from '../jobs/scheduler';
import * as games from '../modules/games';
import * as worker from './worker-client';
import { syncGame as runSync } from './sync';
import { scaled } from '../../../tests/helpers/time';

const tmp = useTmpDir(); const cleanup = useCleanup();
const data = responses as Record<string, unknown>;
// These tests exercise responses and retry budgets, not wall-clock scheduling.
// Advance real source intervals/retry delays virtually; keep default retry policy.
let time = 0;
beforeEach(() => { time = 0; });
const syncGame = (opts: Parameters<typeof runSync>[0]) => runSync({
  now: () => time, sleep: async (ms, signal) => { signal.throwIfAborted(); time += ms; },
  batchSleep: async () => {}, ...opts,
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
for (const problem of ['404', 'schema'] as const) test(`a permanent card ${problem} is counted and logged while later cards, sets and sealed complete`, async () => {
  const dir = tmp(); const rt = await startTestRuntime({ dir, cleanup, env: { CATALOG_UPDATE: 'false' } });
  rt.db.update(catalogGame).set({ enabled: true }).where(eq(catalogGame.id, 'pokemon')).run();
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = String(input); if (!(url in data)) throw new Error(`Unexpected URL: ${url}`);
    if (url.endsWith('/cards/base1-1')) return problem === '404' ? new Response(null, { status: 404 }) : Response.json({ ...(data[url] as object), name: '' });
    return Response.json(data[url]);
  }) as typeof fetch;
  vi.spyOn(worker, 'runSyncInWorker').mockImplementation((gameId, signal) => syncGame({ dataDir: dir, gameId, signal, version: '0.1.0', fetchImpl }));
  const result = await rt.scheduler.runNow('catalog-sync', { gameId: 'pokemon' });
  expect(result).toMatchObject({ status: 'ok', result: { skipped: { invalid: 1 }, setsCompleted: 2, invalidRecords: [{ source: 'tcgdex', externalId: 'base1-1', reason: problem === '404' ? 'not-found' : 'schema' }] } });
  expect(rt.db.select().from(catalogItem).where(eq(catalogItem.kind, 'card')).all()).toHaveLength(5);
  expect(rt.db.select().from(catalogItem).where(eq(catalogItem.kind, 'sealed')).all().length).toBeGreaterThan(0);
  expect(rt.db.select().from(catalogSetImport).all().map(s => s.status)).toEqual(['complete', 'complete']);
  const log = JSON.parse((await lastRun(rt.db, 'catalog-sync'))!.message!);
  expect(log).toMatchObject({ result: { skipped: { invalid: 1 }, invalidRecords: [{ source: 'tcgdex', externalId: 'base1-1' }] } });
}, scaled(15_000));

test('sync skips a schema-invalid catalog record without discarding other records in its batch', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  vi.spyOn(games, 'gameModules').mockReturnValue([moduleFixture]);
  vi.spyOn(moduleFixture, 'load').mockImplementation(async function* () {
    yield setRecord; yield { ...numbered(1), nameEn: '' } as never; yield numbered(2);
    yield { type: 'set-complete', setKey: { source: 'demo-source', externalId: 'set' } };
    yield { type: 'sealed', nameEn: 'Box', category: { source: 'cardmarket', value: 'Box' }, keys: [{ source: 'cardmarket', externalId: '300' }], priceKeys: [], origin: { nameEn: 'cardmarket' } };
  });
  const dir = tmp(); const rt = await startTestRuntime({ dir, cleanup, env: { CATALOG_UPDATE: 'false' } });
  const result = await syncGame({ dataDir: dir, gameId: moduleFixture.manifest.id, version: '0.1.0', signal: new AbortController().signal });
  expect(result).toMatchObject({ items: { inserted: 2 }, skipped: { invalid: 1 }, setsCompleted: 1, invalidRecords: [{ source: 'demo-source', externalId: 'card-1', reason: 'schema' }] });
  expect(rt.db.select().from(catalogItem).where(eq(catalogItem.kind, 'card')).get()?.number).toBe('2');
});

test.each(['503', '429', 'network'])('an unavailable card (%s) is counted, later sets and sealed load, and a second run repairs the partial set', async problem => {
  const dir = tmp(); const rt = await startTestRuntime({ dir, cleanup, env: { CATALOG_UPDATE: 'false' } });
  let unavailable = true; let failedCalls = 0;
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = String(input);
    if (unavailable && url.endsWith('/cards/base1-2')) {
      failedCalls++;
      if (problem === 'network') throw new TypeError('connection reset');
      return new Response(null, { status: Number(problem) });
    }
    if (!(url in data)) throw new Error(`Unexpected URL: ${url}`); return Response.json(data[url]);
  }) as typeof fetch;
  const options = { dataDir: dir, gameId: 'pokemon', version: '0.1.0', signal: new AbortController().signal, fetchImpl };
  const first = await syncGame(options);
  expect(first).toMatchObject({ skipped: { unavailable: 1, invalid: 0 }, unavailableRecords: [{ source: 'tcgdex', externalId: 'base1-2', reason: problem === 'network' ? 'network' : problem === '429' ? 'rate-limit' : 'server' }], setsCompleted: 1 });
  expect(failedCalls).toBe(5);
  expect(rt.db.select().from(catalogSetImport).all().map(s => s.status)).toEqual(['partial', 'complete']);
  expect(rt.db.select().from(catalogItem).where(eq(catalogItem.kind, 'card')).all()).toHaveLength(5);
  expect(rt.db.select().from(catalogItem).where(eq(catalogItem.kind, 'sealed')).all().length).toBeGreaterThan(0);
  unavailable = false;
  expect(await syncGame(options)).toMatchObject({ skipped: { unavailable: 0 }, unavailableRecords: [], setsCompleted: 2 });
  expect(rt.db.select().from(catalogSetImport).all().every(s => s.status === 'complete')).toBe(true);
  expect(rt.db.select().from(catalogItem).where(eq(catalogItem.kind, 'card')).all()).toHaveLength(6);
}, scaled(15_000));

test('ten consecutive unavailable records of one source abort before the eleventh record', async () => {
  const dir = tmp(); const rt = await startTestRuntime({ dir, cleanup, env: { CATALOG_UPDATE: 'false' } });
  const calls: string[] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = String(input); calls.push(url);
    if (url.includes('/cards/unavailable-')) return new Response(null, { status: 503 });
    if (url.endsWith('/en/sets/base1')) return Response.json({ ...(data[url] as object), cards: Array.from({ length: 11 }, (_, n) => ({ id: `unavailable-${n}`, name: 'Synthetic', localId: String(n) })) });
    if (!(url in data)) throw new Error(`Unexpected URL: ${url}`); return Response.json(data[url]);
  }) as typeof fetch;
  await expect(syncGame({ dataDir: dir, gameId: 'pokemon', version: 'test', signal: new AbortController().signal, fetchImpl })).rejects.toMatchObject({ code: 'SOURCE_FETCH', status: 503, consecutiveFailures: 10 });
  expect(calls.filter(url => url.includes('/cards/unavailable-'))).toHaveLength(50);
  expect(calls.some(url => url.endsWith('/cards/unavailable-10'))).toBe(false);
  expect(rt.db.select().from(catalogSetImport).get()?.status).toBe('partial');
  expect(rt.db.select().from(catalogItem).where(eq(catalogItem.kind, 'sealed')).all()).toEqual([]);
}, scaled(15_000));

test.each(['/en/sets', 'products_singles_6.json', 'products_nonsingles_6.json'])('list failure at %s still aborts after retries', async suffix => {
  const dir = tmp(); await startTestRuntime({ dir, cleanup, env: { CATALOG_UPDATE: 'false' } });
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = String(input); if (url.endsWith(suffix)) return new Response(null, { status: 503 });
    if (!(url in data)) throw new Error(`Unexpected URL: ${url}`); return Response.json(data[url]);
  }) as typeof fetch;
  await expect(syncGame({ dataDir: dir, gameId: 'pokemon', version: 'test', signal: new AbortController().signal, fetchImpl })).rejects.toMatchObject({ code: 'SOURCE_FETCH', status: 503 });
}, scaled(15_000));

test.each(['/en/sets/base1', '/de/sets/base1'])('unavailable set details at %s mark a previously complete set partial and later sets continue', async suffix => {
  const dir = tmp(); const rt = await startTestRuntime({ dir, cleanup, env: { CATALOG_UPDATE: 'false' } });
  let unavailable = false;
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = String(input); if (unavailable && url.endsWith(suffix)) return new Response(null, { status: 503 });
    if (!(url in data)) throw new Error(`Unexpected URL: ${url}`); return Response.json(data[url]);
  }) as typeof fetch;
  const options = { dataDir: dir, gameId: 'pokemon', version: 'test', signal: new AbortController().signal, fetchImpl };
  await syncGame(options); unavailable = true;
  expect(await syncGame(options)).toMatchObject({ skipped: { unavailable: 1 }, setsCompleted: 1 });
  expect(rt.db.select().from(catalogSetImport).all().map(s => s.status)).toEqual(['partial', 'complete']);
  unavailable = false; await syncGame(options);
  expect(rt.db.select().from(catalogSetImport).all().every(s => s.status === 'complete')).toBe(true);
}, scaled(15_000));

test('unavailable details of a new set defer import until the next run can classify it', async () => {
  const dir = tmp(); const rt = await startTestRuntime({ dir, cleanup, env: { CATALOG_UPDATE: 'false' } });
  let unavailable = true;
  const options = { dataDir: dir, gameId: 'pokemon', version: 'test', signal: new AbortController().signal, fetchImpl: (async input => {
    const url = String(input);
    if (unavailable && url.endsWith('/en/sets/base1')) return new Response(null, { status: 503 });
    if (!(url in data)) throw new Error(`Unexpected URL: ${url}`);
    return Response.json(data[url]);
  }) as typeof fetch };
  expect(await syncGame(options)).toMatchObject({ skipped: { unavailable: 1 }, setsCompleted: 1 });
  expect(rt.db.select().from(catalogSetImport).all().map(s => s.status)).toEqual(['complete']);
  unavailable = false;
  expect(await syncGame(options)).toMatchObject({ skipped: { unavailable: 0 }, setsCompleted: 2 });
}, scaled(15_000));

test('unavailable details cannot import a digital-only set before its exclusion can be checked', async () => {
  const dir = tmp(); const rt = await startTestRuntime({ dir, cleanup, env: { CATALOG_UPDATE: 'false' } });
  const fetchImpl = (async input => {
    const url = String(input);
    if (url.endsWith('/en/sets/A1')) return new Response(null, { status: 503 });
    if (!(url in data)) throw new Error(`Unexpected URL: ${url}`);
    return Response.json(data[url]);
  }) as typeof fetch;
  expect(await syncGame({ dataDir: dir, gameId: 'pokemon', version: 'test', signal: new AbortController().signal, fetchImpl })).toMatchObject({ skipped: { unavailable: 1 } });
  expect(rt.db.select().from(catalogSetImport).all()).toHaveLength(2);
}, scaled(15_000));


test('50 intermittent unavailable records stop only their source, with fake time and open sets partial', async () => {
  const dir = tmp(); const rt = await startTestRuntime({ dir, cleanup, env: { CATALOG_UPDATE: 'false' } });
  let time = 0; const clock = { now: () => time, sleep: async (ms: number) => { time += ms; } };
  const options = { dataDir: dir, gameId: 'pokemon', version: 'test', signal: new AbortController().signal, ...clock };
  const normalFetch = (async input => Response.json(data[String(input)])) as typeof fetch;
  await syncGame({ ...options, fetchImpl: normalFetch });
  const calls: string[] = [];
  const result = await syncGame({ ...options, fetchImpl: async input => {
    const url = String(input); calls.push(url);
    if (url.endsWith('/en/sets/base1')) return Response.json({ ...(data[url] as object), cards: Array.from({ length: 120 }, (_, n) => ({ id: `budget-${n}`, name: 'Synthetic', localId: String(n + 10) })) });
    if (url.includes('/cards/budget-')) {
      const n = Number(url.split('-').at(-1));
      return n % 2 === 0 ? new Response(null, { status: 503 }) : Response.json({ id: `budget-${n}`, name: 'Synthetic', localId: String(n + 10), variants: { normal: true } });
    }
    return Response.json(data[url]);
  } });
  expect(result.skipped.unavailable).toBe(50);
  expect(calls.filter(url => url.includes('/cards/budget-'))).toHaveLength(50 * 5 + 49);
  expect(calls.some(url => url.endsWith('/cards/budget-99'))).toBe(false);
  expect(calls.some(url => url.endsWith('/en/sets/base4'))).toBe(false);
  expect(calls.some(url => url.endsWith('products_nonsingles_6.json'))).toBe(true);
  expect(result.budget).toMatchObject({ stops: [{ kind: 'source', source: 'tcgdex', reason: 'abgebrochen wegen Budget' }], openSets: expect.arrayContaining([{ game: 'pokemon', source: 'tcgdex', externalId: 'base1' }, { game: 'pokemon', source: 'tcgdex', externalId: 'base4' }]) });
  expect(rt.db.select().from(catalogSetImport).all().every(s => s.status === 'partial')).toBe(true);
  expect(time).toBeGreaterThan(50 * 132_000);
}, scaled(15_000));

test('deadline interrupts Retry-After with fake time and keeps the current and remaining sets partial', async () => {
  const dir = tmp(); const rt = await startTestRuntime({ dir, cleanup, env: { CATALOG_UPDATE: 'false' } });
  let time = 0; const clock = { now: () => time, sleep: async (ms: number) => { time += ms; } };
  const normalFetch = (async input => Response.json(data[String(input)])) as typeof fetch;
  const options = { dataDir: dir, gameId: 'pokemon', version: 'test', signal: new AbortController().signal, ...clock };
  await syncGame({ ...options, fetchImpl: normalFetch }); time = 0;
  const calls: string[] = [];
  const result = await syncGame({ ...options, deadlineMs: 60_000, fetchImpl: async input => {
    const url = String(input); calls.push(url);
    return url.endsWith('/cards/base1-2') ? new Response(null, { status: 503, headers: { 'Retry-After': '300' } }) : Response.json(data[url]);
  } });
  expect(time).toBe(60_000);
  expect(calls.filter(url => url.endsWith('/cards/base1-2'))).toHaveLength(1);
  expect(calls.some(url => url.endsWith('/en/sets/base4'))).toBe(false);
  expect(result.budget).toMatchObject({ stops: [{ kind: 'deadline', reason: 'abgebrochen wegen Budget' }], openSets: expect.arrayContaining([{ game: 'pokemon', source: 'tcgdex', externalId: 'base1' }, { game: 'pokemon', source: 'tcgdex', externalId: 'base4' }]) });
  expect(rt.db.select().from(catalogSetImport).all().every(s => s.status === 'partial')).toBe(true);
}, scaled(15_000));
