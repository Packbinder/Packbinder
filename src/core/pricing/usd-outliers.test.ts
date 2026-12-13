import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { collectionDb } from '../../../tests/helpers/collection';
import { fullModule } from '../../../tests/contract/fixtures/ok-full';
import { tcgcsv } from '../../../modules/sources/tcgcsv';
import responses from '../../../modules/sources/tcgcsv/fixtures/responses.json';
import { addEntry } from '../collection/commands';
import { catalogPriceKey } from '../db/schema/catalog';
import { gameModules } from '../modules/games';
import { setSourceEnabled } from '../settings';
import { syncPrices } from './import';
import { priceReferences } from './references';
import { withPriceRead } from './store/read';
const tmp = useTmpDir(); const cleanup = useCleanup(); afterEach(() => vi.restoreAllMocks());
// Entscheid Orchestrator 25.10.2026 (Spec Preise §5, §7.6): TCGCSV liefert keine Referenz derselben Messgröße desselben Tages
// (`midPrice`/`lowPrice` sind Angebotspreise); USD ist „nicht geprüft“, der Rohwert zählt, ohne Gedächtnis.
const GROUPS = 'https://tcgcsv.com/tcgplayer/71/groups'; const PRICES = 'https://tcgcsv.com/tcgplayer/71/22937/prices';
const recorded = responses as Record<string, { results: Record<string, unknown>[] } | string>;
async function setup() {
  const c = await collectionDb(tmp(), cleanup); await addEntry(c.a, c.input);
  const old = fullModule.manifest; cleanup(() => { fullModule.manifest = old; });
  fullModule.manifest = { ...old, sources: { ...old.sources, tcgcsv: { categoryId: 71, subTypes: { Normal: 'plain' } } } };
  c.db.insert(catalogPriceKey).values({ itemId: c.item.id, variant: 'plain', source: 'tcgcsv', externalId: '485360:Normal', field: 'marketPrice' }).run();
  await setSourceEnabled(c.a, 'tcgcsv', true);
  let market: number | null = 39.5; let version = 0;
  const fetchImpl = (async (url: string) => {
    if (url.endsWith('/last-updated.txt')) return new Response(`2026-10-${String(10 + version).padStart(2, '0')}T20:05:44+0000`);
    if (url === GROUPS) { const g = recorded[GROUPS] as { results: Record<string, unknown>[] }; return Response.json({ ...g, results: g.results.filter(r => r.groupId === 22937) }); }
    // Angebotspreise (`low`/`mid`) bleiben, nur `marketPrice` ändert sich.
    if (url === PRICES) { const p = recorded[PRICES] as { results: Record<string, unknown>[] }; return Response.json({ ...p, results: p.results.map(r => r.productId === 485360 && r.subTypeName === 'Normal' ? { ...r, marketPrice: market } : r) }); }
    return new Response('missing', { status: 404 });
  }) as typeof fetch;
  const run = (day: string, value: number | null) => { market = value; version++; return syncPrices({ db: c.db, gameId: 'demo-game', now: new Date(`${day}T06:00Z`), sources: [tcgcsv], signal: new AbortController().signal, fetchImpl }); };
  const read = (day: string) => withPriceRead(c.db, { day, maxAgeDays: 7 }, r => {
    const key = { gameId: 'demo-game', source: 'tcgcsv', externalId: '485360:Normal', field: 'marketPrice' };
    return { admitted: r.admitted(key), raw: r.raw(key), suspects: r.history(key).suspects };
  });
  return { ...c, run, read };
}

test('no game references a USD field, so there is nothing to check against', () => {
  for (const game of gameModules()) expect(priceReferences(game.manifest, 'tcgcsv').size).toBe(0);
});

test('a tenfold USD jump after a long constant phase counts as the raw value, with no mark, every day', async () => {
  const { run, read } = await setup();
  for (const day of ['2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04']) await run(day, 39.5);
  await run('2026-10-05', 395); await run('2026-10-06', 3950);
  expect(read('2026-10-05')).toMatchObject({ admitted: { minor: 39500 }, raw: { minor: 39500 }, suspects: [] });
  expect(read('2026-10-06').admitted).toMatchObject({ minor: 395000 }); expect(read('2026-10-06').admitted.held).toBeUndefined();
});

test('NULL interrupts and is no market price; repeating the same day gives the result of a single run', async () => {
  const { run, read } = await setup();
  await run('2026-10-01', 39.5); await run('2026-10-02', null);
  expect(read('2026-10-02').admitted.minor).toBeNull();
  await run('2026-10-03', 41);
  for (let n = 0; n < 7; n++) await run('2026-10-04', n % 2 ? 900 : 42);
  expect(read('2026-10-04')).toMatchObject({ admitted: { minor: 4200 }, raw: { minor: 4200 }, suspects: [] });
  expect(read('2026-10-03').admitted.minor).toBe(4100);
});
