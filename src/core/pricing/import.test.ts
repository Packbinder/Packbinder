import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { priceViews } from '../../../tests/helpers/price-file';
import { collectionDb } from '../../../tests/helpers/collection';
import { addEntry } from '../collection/commands';
import type { SourceModule } from '../modules/source-module';
import { demoSources } from '../../../tests/helpers/demo-sources';
import { syncPrices, marketPrice } from './import';
import { priceFetch, pricePoint } from '../db/schema/pricing';
import { catalogPriceKey } from '../db/schema/catalog';
import { setSourceEnabled } from '../settings';
import { openPriceFileRead, pricesDirFor } from '../db/prices/file';
const tmp = useTmpDir(); const cleanup = useCleanup(); afterEach(() => vi.restoreAllMocks());
async function setup() {
  const c = await collectionDb(tmp(), cleanup); await addEntry(c.a, c.input);
  c.db.delete(catalogPriceKey).run();
  c.db.insert(catalogPriceKey).values({ itemId: c.item.id, variant: 'plain', source: 'demo-source', externalId: 'used', field: 'trend' }).run();
  const source: SourceModule = { ...demoSources[0], capabilities: { ...demoSources[0].capabilities, prices: { fields: { trend: { currency: 'EUR' } } } },
    async *priceGuide() { yield { externalId: 'used', fields: { trend: 12.34, avg30: 99 } }; yield { externalId: 'unused', fields: { trend: 40, avg30: null } }; },
  };
  return { ...c, source };
}
test('fake source price guide stores only IDs and fields needed by entries', async () => {
  const { db, source } = await setup();
  await syncPrices({ db, gameId: 'demo-game', now: new Date('2026-10-22T06:00Z'), sources: [source], signal: new AbortController().signal });
  // Nach dem Umzug schreibt der Import nur in die Preisdatei des Spiels, nie mehr in price_point.
  expect(db.select().from(pricePoint).all()).toEqual([]);
  const file = openPriceFileRead(pricesDirFor(db), 'demo-game')!; cleanup(() => file.close());
  expect(priceViews(file).prepare('SELECT source, external_id, field, currency, value_minor, valid_from FROM v_current').all()).toEqual([{ source: 'demo-source', external_id: 'used', field: 'trend', currency: 'EUR', value_minor: 1234, valid_from: '2026-10-22' }]);
  expect(marketPrice(db, { gameId: 'demo-game', source: 'demo-source', externalId: 'used', field: 'trend', day: '2026-10-22' })).toMatchObject({ minor: 1234, priceDay: '2026-10-22', hints: [] });
});
test('yesterday positive, today empty and rerun today zero never retain an older value', async () => {
  const { db, source } = await setup(); const signal = new AbortController().signal;
  const run = (day: string) => syncPrices({ db, gameId: 'demo-game', now: new Date(`${day}T06:00Z`), sources: [source], signal });
  await run('2026-10-21'); await run('2026-10-22');
  source.priceGuide = async function* () { yield { externalId: 'used', fields: { trend: 0 } }; };
  await run('2026-10-22');
  expect(db.select().from(pricePoint).where(eq(pricePoint.day, '2026-10-22')).all()).toEqual([]);
  expect(marketPrice(db, { gameId: 'demo-game', source: source.id, externalId: 'used', field: 'trend', day: '2026-10-22' }).minor).toBeNull();
  source.priceGuide = async function* () { yield { externalId: 'used', fields: { trend: null } }; };
  await run('2026-10-23');
  expect(marketPrice(db, { gameId: 'demo-game', source: source.id, externalId: 'used', field: 'trend', day: '2026-10-23' }).minor).toBeNull();
});
test('error retains last ok with fetch-failed for at most seven days; off prevents fetch and value', async () => {
  const { db, a, source } = await setup(); const signal = new AbortController().signal;
  const run = (day: string) => syncPrices({ db, gameId: 'demo-game', now: new Date(`${day}T06:00Z`), sources: [source], signal });
  await run('2026-10-14');
  source.priceGuide = async function* () { throw Error('synthetic outage'); };
  await run('2026-10-21');
  const lookup = (day: string) => marketPrice(db, { gameId: 'demo-game', source: source.id, externalId: 'used', field: 'trend', day });
  expect(lookup('2026-10-21')).toMatchObject({ minor: 1234, hints: ['fetch-failed'] });
  await run('2026-10-22'); expect(lookup('2026-10-22')).toMatchObject({ minor: null, hints: ['stale'] });
  await setSourceEnabled(a, source.id, false); await run('2026-10-23');
  expect(db.select().from(priceFetch).where(eq(priceFetch.day, '2026-10-23')).get()?.status).toBe('off');
  expect(lookup('2026-10-23')).toMatchObject({ minor: null, hints: ['source-off'] });
});


test('empty scope is an error on successive days in both import_run and price_fetch', async () => {
  const { db, source } = await setup(); db.delete(catalogPriceKey).run();
  for (const day of ['2026-11-13', '2026-11-14']) {
    const result = await syncPrices({ db, gameId: 'demo-game', now: new Date(`${day}T06:00Z`), sources: [source], signal: new AbortController().signal });
    expect(result.sources[source.id]).toMatchObject({ status: 'error', error: 'PRICE_SCOPE_EMPTY', stored: 0 });
    expect(db.select().from(priceFetch).where(eq(priceFetch.day, day)).get()).toMatchObject({ status: 'error', lastError: 'PRICE_SCOPE_EMPTY' });
    const file = openPriceFileRead(pricesDirFor(db), 'demo-game')!;
    try { expect(file.prepare('SELECT status, error_code FROM import_run WHERE day = ?').get(day)).toEqual({ status: 'error', error_code: 'PRICE_SCOPE_EMPTY' }); } finally { file.close(); }
  }
});

test('source data without any scoped values fails before publication and retains the previous day', async () => {
  const { db, source } = await setup();
  const run = (day: string) => syncPrices({ db, gameId: 'demo-game', now: new Date(`${day}T06:00Z`), sources: [source], signal: new AbortController().signal });
  await run('2026-11-13');
  source.priceGuide = async function* () { yield { externalId: 'unmapped', fields: { trend: 10 } }; };
  expect((await run('2026-11-14')).sources[source.id]).toMatchObject({ status: 'error', error: 'PRICE_SCOPE_UNMATCHED', stored: 0 });
  expect(marketPrice(db, { gameId: 'demo-game', source: source.id, externalId: 'used', field: 'trend', day: '2026-11-14' })).toMatchObject({ minor: 1234, hints: ['fetch-failed'] });
});
