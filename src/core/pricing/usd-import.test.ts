import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { priceViews } from '../../../tests/helpers/price-file';
import { collectionDb } from '../../../tests/helpers/collection';
import { fullModule } from '../../../tests/contract/fixtures/ok-full';
import { tcgcsv } from '../../../modules/sources/tcgcsv';
import responses from '../../../modules/sources/tcgcsv/fixtures/responses.json';
import { addEntry } from '../collection/commands';
import { catalogItem, catalogPriceKey } from '../db/schema/catalog';
import { instanceMeta } from '../db/schema/meta';
import { priceFetch } from '../db/schema/pricing';
import { openPriceFileRead, openPriceFileWrite, pricesDirFor } from '../db/prices/file';
import { setSourceEnabled } from '../settings';
import { marketPrice, syncPrices } from './import';
import { collectionEntry } from '../db/schema/collection';
import { beginImport } from './store/import';
import { localFileRelease } from './store/files';
import { pruneOutsideScope } from './store/prune';
import { collectionValue } from './value';
import { setPriceProfileSync } from './visibility';
const tmp = useTmpDir(); const cleanup = useCleanup(); afterEach(() => vi.restoreAllMocks());
// Aufgezeichnete Lorcana-Gruppe (nur IDs echt, Preise synthetisch): Produkt 485360 mit `Normal` 39,50 und `Cold Foil` 35,86.
const GROUPS = 'https://tcgcsv.com/tcgplayer/71/groups'; const PRICES = 'https://tcgcsv.com/tcgplayer/71/22937/prices';
const recorded = responses as Record<string, unknown>;
type Envelope = { success: boolean; errors: unknown[]; results: Record<string, unknown>[] };
function server() {
  const state = { lastUpdated: '2026-10-24T20:05:44+0000', prices: recorded[PRICES] as Envelope, urls: [] as string[] };
  const fetchImpl = (async (url: string) => {
    state.urls.push(String(url));
    if (url.endsWith('/last-updated.txt')) return new Response(state.lastUpdated);
    if (url === GROUPS) return Response.json({ ...(recorded[GROUPS] as Envelope), results: (recorded[GROUPS] as Envelope).results.filter(g => g.groupId === 22937) });
    if (url === PRICES) return Response.json(state.prices);
    return new Response('missing', { status: 404 });
  }) as typeof fetch;
  return { state, fetchImpl };
}
async function setup() {
  const c = await collectionDb(tmp(), cleanup); await addEntry(c.a, c.input);
  c.db.update(catalogItem).set({ variants: ['plain', 'reverse'] }).where(eq(catalogItem.id, c.item.id)).run();
  // Das Testspiel bekommt TCGCSV mit Untertyp-Tabelle (Normal → plain, Cold Foil → reverse).
  const old = fullModule.manifest; cleanup(() => { fullModule.manifest = old; });
  fullModule.manifest = { ...old, sources: { ...old.sources, tcgcsv: { categoryId: 71, subTypes: { Normal: 'plain', 'Cold Foil': 'reverse' } } } };
  c.db.insert(catalogPriceKey).values({ itemId: c.item.id, variant: 'plain', source: 'tcgcsv', externalId: '485360:Normal', field: 'marketPrice' }).run();
  const s = server();
  const run = (day: string) => syncPrices({ db: c.db, gameId: 'demo-game', now: new Date(`${day}T06:00Z`), sources: [tcgcsv], signal: new AbortController().signal, fetchImpl: s.fetchImpl });
  const usd = (day: string, externalId = '485360:Normal') => marketPrice(c.db, { gameId: 'demo-game', source: 'tcgcsv', externalId, field: 'marketPrice', day });
  return { ...c, ...s, run, usd };
}

test('off by default on a new instance: no request, day off; switched on, USD series with currency USD', async () => {
  const { db, a, state, run, usd } = await setup();
  expect((await run('2026-10-24')).sources.tcgcsv).toMatchObject({ status: 'off' });
  expect(state.urls).toEqual([]);
  await setSourceEnabled(a, 'tcgcsv', true);
  expect((await run('2026-10-25')).sources.tcgcsv).toMatchObject({ status: 'ok', stored: 1, dataCreatedAt: '2026-10-24T20:05:44.000Z' });
  expect(usd('2026-10-25')).toMatchObject({ minor: 3950, priceDay: '2026-10-25', hints: [] });
  const file = openPriceFileRead(pricesDirFor(db), 'demo-game')!; cleanup(() => file.close());
  expect(priceViews(file).prepare("SELECT external_id, field, currency, value_minor FROM v_current WHERE source = 'tcgcsv'").all()).toEqual([{ external_id: '485360:Normal', field: 'marketPrice', currency: 'USD', value_minor: 3950 }]);
});

test('two subtypes of one product never overwrite each other', async () => {
  const { db, a, run, usd } = await setup(); await setSourceEnabled(a, 'tcgcsv', true);
  const item = db.select().from(catalogPriceKey).get()!.itemId;
  db.insert(catalogPriceKey).values({ itemId: item, variant: 'reverse', source: 'tcgcsv', externalId: '485360:Cold Foil', field: 'marketPrice' }).run();
  await addEntry(a, { itemId: item, quantity: 1, language: 'en', variant: 'reverse', condition: 'NM' });
  await run('2026-10-25');
  expect(usd('2026-10-25').minor).toBe(3950); expect(usd('2026-10-25', '485360:Cold Foil').minor).toBe(3586);
});

test('a group with success=false or the budget ending mid-game makes the day an error and never writes NULL', async () => {
  const { db, a, state, run, usd } = await setup(); await setSourceEnabled(a, 'tcgcsv', true);
  await run('2026-10-24');
  state.prices = { ...state.prices, success: false }; state.lastUpdated = '2026-10-25T20:05:44+0000';
  expect((await run('2026-10-25')).sources.tcgcsv).toMatchObject({ status: 'error', stored: 0 });
  expect(usd('2026-10-25')).toMatchObject({ minor: 3950, priceDay: '2026-10-24', hints: ['fetch-failed'] });
  // Budget: noch zwei Anfragen frei (last-updated, Gruppen), die Preise der Gruppe fehlen → error, voriger Stand bleibt.
  state.prices = recorded[PRICES] as Envelope;
  const hour = new Date().toISOString().slice(0, 13);
  db.insert(instanceMeta).values({ key: 'source:tcgcsv:requests', value: JSON.stringify({ [hour]: 9998 }) }).onConflictDoUpdate({ target: instanceMeta.key, set: { value: JSON.stringify({ [hour]: 9998 }) } }).run();
  const before = state.urls.length;
  const result = await run('2026-10-26');
  expect(result.sources.tcgcsv).toMatchObject({ status: 'error' }); expect(result.sources.tcgcsv.error).toMatch(/Budget/);
  expect(state.urls.length - before).toBe(2);
  expect(usd('2026-10-26')).toMatchObject({ minor: 3950, priceDay: '2026-10-24', hints: ['fetch-failed'] });
  expect(db.select().from(priceFetch).where(eq(priceFetch.day, '2026-10-26')).get()?.status).toBe('error');
});

test('last-updated unchanged: ok/unchanged without loading the groups; a grown scope loads fully', async () => {
  const { db, a, state, run, usd } = await setup(); await setSourceEnabled(a, 'tcgcsv', true);
  await run('2026-10-24'); const before = state.urls.length;
  expect((await run('2026-10-25')).sources.tcgcsv).toMatchObject({ status: 'ok', unchanged: true, stored: 0, dataCreatedAt: '2026-10-24T20:05:44.000Z' });
  expect(state.urls.slice(before)).toEqual(['https://tcgcsv.com/last-updated.txt']);
  expect(usd('2026-10-25')).toMatchObject({ minor: 3950, priceDay: '2026-10-25', hints: [] });
  // Neue Bestandsreihe: gleicher Datenstand, aber größerer Umfang → vollständig laden.
  const item = db.select().from(catalogPriceKey).get()!.itemId;
  db.insert(catalogPriceKey).values({ itemId: item, variant: 'reverse', source: 'tcgcsv', externalId: '485360:Cold Foil', field: 'marketPrice' }).run();
  await addEntry(a, { itemId: item, quantity: 1, language: 'en', variant: 'reverse', condition: 'NM' });
  const next = state.urls.length;
  expect((await run('2026-10-26')).sources.tcgcsv).toMatchObject({ status: 'ok', stored: 2 });
  expect(state.urls.slice(next)).toEqual(['https://tcgcsv.com/last-updated.txt', GROUPS, PRICES]);
  expect(usd('2026-10-26', '485360:Cold Foil').minor).toBe(3586);
  // Ein Fehler zieht den Marker nie vor: neuer Datenstand, Gruppe kaputt → error; danach derselbe Datenstand lädt wieder voll.
  state.lastUpdated = '2026-10-26T20:05:44+0000'; state.prices = { ...state.prices, success: false };
  expect((await run('2026-10-27')).sources.tcgcsv.status).toBe('error');
  state.prices = recorded[PRICES] as Envelope; const last = state.urls.length;
  expect((await run('2026-10-28')).sources.tcgcsv).toMatchObject({ status: 'ok', stored: 2 });
  expect(state.urls.slice(last)).toHaveLength(3);
});

// Gegenlesen PR #51, medium 2: Profil abwärts mit Löschen entfernt Reihen; zurück bei Pro muss der nächste Abruf voll laden, auch wenn
// `last-updated` und die Umfangsprüfsumme gleich sind.
test('pruning after a profile change down forgets the import state: back at Pro the next run loads fully', async () => {
  const { db, a, item, state, run, usd } = await setup(); await setSourceEnabled(a, 'tcgcsv', true);
  setPriceProfileSync(db, 'pro');
  db.insert(catalogItem).values({ ...item, id: 'card-b', number: '2', numberKey: '2', slug: 'b' }).run();
  db.insert(catalogPriceKey).values({ itemId: 'card-b', variant: 'plain', source: 'tcgcsv', externalId: '485360:Cold Foil', field: 'marketPrice' }).run();
  expect((await run('2026-10-24')).sources.tcgcsv).toMatchObject({ status: 'ok', stored: 2 });
  setPriceProfileSync(db, 'hobby');
  await pruneOutsideScope(db, pricesDirFor(db), 'hobby', localFileRelease(pricesDirFor(db)));
  expect(usd('2026-10-24', '485360:Cold Foil').minor).toBeNull();
  setPriceProfileSync(db, 'pro');
  const before = state.urls.length;
  expect((await run('2026-10-25')).sources.tcgcsv).toMatchObject({ status: 'ok', stored: 2 });
  expect(state.urls.slice(before)).toEqual(['https://tcgcsv.com/last-updated.txt', GROUPS, PRICES]);
  expect(usd('2026-10-25', '485360:Cold Foil').minor).toBe(3586);
});

// Gegenlesen PR #51, medium 3: ein erfolgreicher erneuter Abruf am selben Tag (unverändert) zählt als Prüfzeitpunkt; ein Konto, das
// zwischen den Abrufen eingetragen hat, bekommt danach den Marktwert. Der Datenstand bleibt der des Imports.
test('an unchanged re-check later the same day counts for an entry added in between', async () => {
  const { db, a, b, input, fetchImpl } = await setup(); await setSourceEnabled(a, 'tcgcsv', true);
  db.update(collectionEntry).set({ ownedSince: '2026-10-24T05:00:00.000Z' }).run();
  const at = (time: string) => syncPrices({ db, gameId: 'demo-game', now: new Date(`2026-10-24T${time}Z`), timezone: 'UTC', sources: [tcgcsv], signal: new AbortController().signal, fetchImpl });
  expect((await at('06:00')).sources.tcgcsv).toMatchObject({ status: 'ok', stored: 1 });
  await addEntry(b, input);
  db.update(collectionEntry).set({ ownedSince: '2026-10-24T08:00:00.000Z' }).where(eq(collectionEntry.userId, 'b')).run();
  const usdOf = async (ctx: typeof b) => (await collectionValue(ctx, {}, { now: new Date('2026-10-24T13:00:00Z'), timezone: 'UTC' })).byCurrency.USD.entries[0];
  expect(await usdOf(b)).toMatchObject({ basis: 'none' });
  expect((await at('12:00')).sources.tcgcsv).toMatchObject({ status: 'ok', unchanged: true, dataCreatedAt: '2026-10-24T20:05:44.000Z' });
  expect(await usdOf(b)).toMatchObject({ basis: 'market', minor: 3950 });
  expect(await usdOf(a)).toMatchObject({ basis: 'market', minor: 3950 });
});


test('an old empty ok version marker cannot make another empty scope unchanged/ok', async () => {
  const { db, a, state, run } = await setup();
  await run('2026-10-22'); // off, migration initialized
  db.delete(catalogPriceKey).run();
  const file = openPriceFileWrite(pricesDirFor(db), 'demo-game');
  try {
    beginImport(file, { source: 'tcgcsv', currency: 'USD', scope: [] }).commit({
      day: '2026-10-23', now: new Date('2026-10-23T06:00Z'), dataCreatedAt: null,
      state: JSON.stringify({ version: state.lastUpdated, scope: '0:0' }),
    });
  } finally { file.close(); }
  await setSourceEnabled(a, 'tcgcsv', true);
  expect((await run('2026-10-24')).sources.tcgcsv).toMatchObject({ status: 'error', error: 'PRICE_SCOPE_EMPTY' });
  expect(state.urls).toEqual([]);
});
