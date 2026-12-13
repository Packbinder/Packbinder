import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { collectionDb, ownedEarly } from '../../../tests/helpers/collection';
import { fullModule } from '../../../tests/contract/fixtures/ok-full';
import { tcgcsv } from '../../../modules/sources/tcgcsv';
import { gameModules } from '../modules/games';
import { configSchema } from '../../../modules/sources/tcgcsv/price-guide';
import recording from '../../../modules/sources/tcgcsv/fixtures/recording.json';
import responses from '../../../modules/sources/tcgcsv/fixtures/responses.json';
import { addEntry } from '../collection/commands';
import { catalogItem, catalogPriceKey } from '../db/schema/catalog';
import { setSourceEnabled } from '../settings';
import { marketPrice, syncPrices } from './import';
import { collectionValue } from './value';
import { itemPriceHistory, setPriceProfileSync } from './visibility';
const tmp = useTmpDir(); const cleanup = useCleanup(); afterEach(() => vi.restoreAllMocks());
const GROUPS = 'https://tcgcsv.com/tcgplayer/71/groups'; const PRICES = 'https://tcgcsv.com/tcgplayer/71/22937/prices';
const recorded = responses as Record<string, { results: Record<string, unknown>[] } | string>;
const fetchImpl = (async (url: string) => {
  if (url.endsWith('/last-updated.txt')) return new Response(recorded[url] as string);
  if (url === GROUPS) { const g = recorded[GROUPS] as { results: Record<string, unknown>[] }; return Response.json({ ...g, results: g.results.filter(r => r.groupId === 22937) }); }
  if (url === PRICES) return Response.json(recorded[PRICES]);
  return new Response('missing', { status: 404 });
}) as typeof fetch;
async function setup() {
  const c = await collectionDb(tmp(), cleanup);
  const old = fullModule.manifest; cleanup(() => { fullModule.manifest = old; });
  // Testspiel: plain hat erst die EUR-Quelle, dann USD; Untertyp Normal → plain.
  fullModule.manifest = { ...old, sources: { ...old.sources, tcgcsv: { categoryId: 71, subTypes: { Normal: 'plain' } } },
    priceKeys: { ...old.priceKeys, plain: [...old.priceKeys.plain, { source: 'tcgcsv', field: 'marketPrice' }] } };
  c.db.insert(catalogPriceKey).values({ itemId: c.item.id, variant: 'plain', source: 'tcgcsv', externalId: '485360:Normal', field: 'marketPrice' }).run();
  await setSourceEnabled(c.a, 'tcgcsv', true);
  const run = (day: string) => syncPrices({ db: c.db, gameId: 'demo-game', now: new Date(`${day}T06:00Z`), sources: [tcgcsv], signal: new AbortController().signal, fetchImpl });
  const usd = (day: string) => marketPrice(c.db, { gameId: 'demo-game', source: 'tcgcsv', externalId: '485360:Normal', field: 'marketPrice', day });
  return { ...c, run, usd };
}

test('manifests: category IDs as recorded, one subtype per variant, only variants of the game', () => {
  for (const game of gameModules()) {
    const config = game.manifest.sources.tcgcsv; if (!config) continue;
    const parsed = configSchema.parse(config);
    expect(parsed.categoryId).toBe((recording.categories as Record<string, { categoryId: number }>)[game.manifest.id].categoryId);
    expect(Object.values(parsed.subTypes).every(v => game.manifest.variants.some(known => known.id === v))).toBe(true);
  }
  expect(gameModules().filter(g => g.manifest.sources.tcgcsv).map(g => g.manifest.id).sort()).toEqual(['lorcana', 'magic', 'pokemon']);
});

test('USD only for entries in English: a German entry needs no USD series and has none', async () => {
  const { a, run, usd, input } = await setup();
  await addEntry(a, { ...input, language: 'de' });
  expect((await run('2026-10-24')).sources.tcgcsv).toMatchObject({ status: 'error', error: 'PRICE_SCOPE_EMPTY', stored: 0 });
  expect(usd('2026-10-24').minor).toBeNull();
  await addEntry(a, { ...input, language: 'en' });
  expect((await run('2026-10-25')).sources.tcgcsv).toMatchObject({ status: 'ok', stored: 1 });
  expect(usd('2026-10-25').minor).toBe(3950);
});

test('an ambiguous key (same productId:subTypeName on two objects) is rejected and counted; no merge, no alias, no price', async () => {
  const { db, a, b, item, run, usd, input } = await setup();
  db.insert(catalogItem).values({ ...item, id: 'second-card', number: '2', numberKey: '2', slug: `${item.slug}-2` }).run();
  db.insert(catalogPriceKey).values({ itemId: 'second-card', variant: 'plain', source: 'tcgcsv', externalId: '485360:Normal', field: 'marketPrice' }).run();
  await addEntry(a, input); await addEntry(b, { ...input, itemId: 'second-card' });
  for (const profile of ['hobby', 'pro'] as const) {
    setPriceProfileSync(db, profile);
    expect((await run(profile === 'hobby' ? '2026-10-24' : '2026-10-25')).sources.tcgcsv).toMatchObject({ status: 'error', error: 'PRICE_SCOPE_EMPTY', stored: 0, ambiguous: 1 });
  }
  expect(usd('2026-10-25').minor).toBeNull();
  expect(db.select().from(catalogItem).where(eq(catalogItem.id, 'second-card')).get()?.status).toBe('active');
});

test('the EUR value never falls back to USD, and history shows a USD series only for an own English entry', async () => {
  const { db, a, run, input, item } = await setup();
  await addEntry(a, { ...input, language: 'de', purchaseMinor: 500 }); ownedEarly(db);
  await run('2026-10-24');
  // EUR: kein Marktwert der EUR-Quelle → Kaufpreis-Ersatz, nie der USD-Wert.
  const value = await collectionValue(a, {}, { now: new Date('2026-10-24T12:00Z') });
  expect(value.total.market).toEqual({}); expect(value.entries[0]).toMatchObject({ basis: 'purchase', minor: 500, source: null });
  const now = { now: new Date('2026-10-24T12:00Z') };
  expect(itemPriceHistory(a, item.id, 'plain', now)?.series.map(s => s.source)).not.toContain('tcgcsv');
  await addEntry(a, { ...input, language: 'en' }); ownedEarly(db); await run('2026-10-25');
  const series = itemPriceHistory(a, item.id, 'plain', { now: new Date('2026-10-25T12:00Z') })?.series.find(s => s.source === 'tcgcsv');
  expect(series).toMatchObject({ currency: 'USD', points: [{ day: '2026-10-25', minor: 3950 }] });
});
