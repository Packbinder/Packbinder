import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { collectionDb, ownedEarly } from '../../../tests/helpers/collection';
import { fullModule } from '../../../tests/contract/fixtures/ok-full';
import { demoSources } from '../../../tests/helpers/demo-sources';
import { tcgcsv } from '../../../modules/sources/tcgcsv';
import responses from '../../../modules/sources/tcgcsv/fixtures/responses.json';
import { addEntry } from '../collection/commands';
import { catalogItem, catalogPriceKey } from '../db/schema/catalog';
import { listEntryRows } from '../collection/repo/list';
import { setAccountCurrenciesSync } from './currency';
import { collectionSnapshot } from '../db/schema/pricing';
import type { SourceModule } from '../modules/source-module';
import { setSourceEnabled } from '../settings';
import { exportCollection } from '../exchange/export';
import { exportSchema } from '../exchange/format';
import { restoreCollection } from '../exchange/restore';
import { syncPrices } from './import';
import { snapshotAll, snapshotSeries } from './snapshot';
import { catalogPrices, collectionValue } from './value';
import { historyForLanguage, itemPriceHistory, setPriceProfileSync } from './visibility';
// Wie der Kontoweg (`updateAccountProfile`), ohne Land und Sprache.
const setAccountCurrenciesAsync = async (ctx: Parameters<typeof setAccountCurrenciesSync>[0], currencies: unknown) => setAccountCurrenciesSync(ctx, currencies);
const tmp = useTmpDir(); const cleanup = useCleanup(); afterEach(() => vi.restoreAllMocks());
// Synthetische Preise: EUR 12,34 aus der Demo-Quelle (Schlüssel `used`), USD 39,50 aus der aufgezeichneten TCGCSV-Gruppe.
const GROUPS = 'https://tcgcsv.com/tcgplayer/71/groups'; const PRICES = 'https://tcgcsv.com/tcgplayer/71/22937/prices';
const recorded = responses as Record<string, { results: Record<string, unknown>[] } | string>;
const fetchImpl = (async (url: string) => {
  if (url.endsWith('/last-updated.txt')) return new Response(recorded[url] as string);
  if (url === GROUPS) { const g = recorded[GROUPS] as { results: Record<string, unknown>[] }; return Response.json({ ...g, results: g.results.filter(r => r.groupId === 22937) }); }
  if (url === PRICES) return Response.json(recorded[PRICES]);
  return new Response('missing', { status: 404 });
}) as typeof fetch;
const NOW = new Date('2026-10-24T12:00Z');
async function setup(opts: { eur?: boolean } = {}) {
  const c = await collectionDb(tmp(), cleanup);
  const old = fullModule.manifest; cleanup(() => { fullModule.manifest = old; });
  fullModule.manifest = { ...old, sources: { ...old.sources, tcgcsv: { categoryId: 71, subTypes: { Normal: 'plain' } } },
    priceKeys: { ...old.priceKeys, plain: [...old.priceKeys.plain, { source: 'tcgcsv', field: 'marketPrice' }] } };
  c.db.delete(catalogPriceKey).run();
  c.db.insert(catalogPriceKey).values([{ itemId: c.item.id, variant: 'plain', source: 'demo-source', externalId: 'used', field: 'trend' },
    { itemId: c.item.id, variant: 'plain', source: 'tcgcsv', externalId: '485360:Normal', field: 'marketPrice' }]).run();
  await setSourceEnabled(c.a, 'tcgcsv', true);
  const eur: SourceModule = { ...demoSources[0], async *priceGuide() { if (opts.eur !== false) yield { externalId: 'used', fields: { trend: 12.34 } }; } };
  const sync = () => syncPrices({ db: c.db, gameId: 'demo-game', now: new Date('2026-10-24T06:00Z'), sources: [eur, tcgcsv], signal: new AbortController().signal, fetchImpl });
  const add = async (patch: Record<string, unknown>) => { const r = await addEntry(c.a, { ...c.input, ...patch }); if (!('entry' in r)) throw Error('dup'); ownedEarly(c.db); return r.entry; };
  return { ...c, sync, add };
}

test('byCurrency: EUR and USD separately, never summed; the EUR part is the previous summary', async () => {
  const { a, sync, add } = await setup();
  await add({ purchaseMinor: 1000 }); await sync();
  const value = await collectionValue(a, {}, { now: NOW });
  expect(Object.keys(value.byCurrency)).toEqual(['EUR', 'USD']);
  expect(value.byCurrency.EUR.total).toEqual(value.total);
  expect(value.total.market).toEqual({ 'demo-source': { minor: 1234, pieces: 1 } });
  expect(value.byCurrency.USD.total.market).toEqual({ tcgcsv: { minor: 3950, pieces: 1 } });
  expect(value.byCurrency.USD.entries[0]).toMatchObject({ basis: 'market', minor: 3950, source: 'tcgcsv', purchaseCurrency: 'EUR' });
  // Einstand nur in der Kaufpreiswährung: in USD gibt es keinen Einstand und keine Differenz.
  expect(value.byCurrency.USD.total.cost).toEqual({ minor: 0, pieces: 0, unknownPieces: 0 });
  expect(value.byCurrency.USD.total.difference).toEqual({ minor: 0, comparablePieces: 0 });
  expect(value.total.difference).toEqual({ minor: 234, comparablePieces: 1 });
});

test('EUR missing, USD present, purchase 5 €: EUR purchase fallback 5 € plus a separate USD market value (Spec §7.4)', async () => {
  const { a, sync, add } = await setup({ eur: false });
  await add({ purchaseMinor: 500 }); await sync();
  const value = await collectionValue(a, {}, { now: NOW });
  expect(value.byCurrency.EUR.entries[0]).toMatchObject({ basis: 'purchase', minor: 500 });
  expect(value.byCurrency.EUR.total.purchaseFallback).toEqual({ minor: 500, pieces: 1 });
  expect(value.byCurrency.USD.entries[0]).toMatchObject({ basis: 'market', minor: 3950 });
  expect(value.byCurrency.USD.total.purchaseFallback).toEqual({ minor: 0, pieces: 0 });
});

test('purchase in USD: cost and difference in USD; EUR has neither cost nor a USD fallback; a German entry has no USD value', async () => {
  const { a, sync, add } = await setup({ eur: false });
  await add({ purchaseMinor: 1000, purchaseCurrency: 'USD' }); await add({ language: 'de', purchaseMinor: 300, purchaseCurrency: 'USD' }); await sync();
  const value = await collectionValue(a, {}, { now: NOW });
  const [en, de] = value.byCurrency.USD.entries;
  expect(en).toMatchObject({ basis: 'market', minor: 3950, purchaseCurrency: 'USD' });
  expect(de).toMatchObject({ basis: 'purchase', minor: 300, source: null });
  expect(value.byCurrency.USD.total.cost).toEqual({ minor: 1300, pieces: 2, unknownPieces: 0 });
  expect(value.byCurrency.USD.total.difference).toEqual({ minor: 3950 - 1000, comparablePieces: 2 });
  expect(value.byCurrency.EUR.entries.map(e => e.basis)).toEqual(['none', 'none']);
  expect(value.byCurrency.EUR.total.cost).toEqual({ minor: 0, pieces: 0, unknownPieces: 0 });
  expect(value.byCurrency.EUR.total.withoutValue).toEqual({ pieces: 2 });
});

test('TCGCSV off: only EUR; EUR never falls back to USD', async () => {
  const { a, sync, add } = await setup({ eur: false });
  await add({}); await sync(); await setSourceEnabled(a, 'tcgcsv', false);
  const value = await collectionValue(a, {}, { now: NOW });
  expect(Object.keys(value.byCurrency)).toEqual(['EUR']);
  expect(value.entries[0]).toMatchObject({ basis: 'none', minor: null });
});

test('daily snapshot stores currency parts; readers never add them up; TCGCSV off hides USD without an EUR substitute; old rows are EUR', async () => {
  const { db, a, sync, add } = await setup();
  await add({ purchaseMinor: 1000 }); await sync();
  await snapshotAll(NOW, { db, timezone: 'UTC', maxAgeDays: 7 });
  const row = db.select().from(collectionSnapshot).get()!;
  expect(row).toMatchObject({ sources: { 'demo-source': { market_minor: 1234, pieces: 1, purchase_minor: 1000, pieces_without_purchase: 0 } }, costMinor: 1000, costPieces: 1 });
  expect(row.currencies).toEqual({ USD: { purchase_fallback_minor: 0, cost_minor: 0, cost_pieces: 0, pieces_without_value: 0, sources: { tcgcsv: { market_minor: 3950, pieces: 1, purchase_minor: 0, pieces_without_purchase: 1 } }, price_day: '2026-10-24', hint: [] } });
  db.insert(collectionSnapshot).values({ ...row, day: '2026-10-23', currencies: null }).run();
  const series = await snapshotSeries(a, { from: '2026-10-23', to: '2026-10-24' });
  expect(series[1]).toMatchObject({ valueMinor: 1234, costMinor: 1000, currencies: { USD: { valueMinor: 3950, costMinor: 0, costKnown: false, market: { tcgcsv: { minor: 3950, pieces: 1 } } } } });
  expect(series[0].currencies).toEqual({});
  await setSourceEnabled(a, 'tcgcsv', false);
  const hidden = await snapshotSeries(a, { from: '2026-10-24', to: '2026-10-24' });
  expect(hidden[0]).toMatchObject({ valueMinor: 1234, purchaseFallbackMinor: 0, currencies: {} });
});

test('export carries purchase currency and currency parts; restore on an instance with TCGCSV off keeps USD stored but hidden', async () => {
  const source = await setup();
  await source.add({ purchaseMinor: 1000, purchaseCurrency: 'USD' }); await source.sync();
  await snapshotAll(NOW, { db: source.db, timezone: 'UTC', maxAgeDays: 7 });
  const doc = await exportCollection(source.a);
  expect(exportSchema.safeParse(doc).success).toBe(true);
  expect(doc.entries[0].purchaseCurrency).toBe('USD');
  expect(doc.snapshots[0].currencies?.USD).toMatchObject({ cost_minor: 1000, cost_pieces: 1, sources: { tcgcsv: { market_minor: 3950 } } });
  // Ein älterer Export ohne Währungsanteile gilt als EUR.
  const older = structuredClone(doc); delete older.snapshots[0].currencies; older.exportId = 'older';
  const target = await collectionDb(tmp(), cleanup);
  await restoreCollection(target.b, JSON.stringify(doc));
  const restored = target.db.select().from(collectionSnapshot).get()!;
  expect(restored.currencies).toEqual(doc.snapshots[0].currencies);
  const series = await snapshotSeries(target.b, { from: '2026-10-24', to: '2026-10-24' });
  expect(series[0].currencies).toEqual({}); expect(series[0].valueMinor).toBe(doc.snapshots[0].sources['demo-source'].market_minor);
  expect((await exportCollection(target.b)).entries[0].purchaseCurrency).toBe('USD');
  await restoreCollection(target.c, JSON.stringify(older));
  expect(target.db.select().from(collectionSnapshot).all().find(r => r.userId === 'c')?.currencies).toBeNull();
});

test('catalog prices: EUR by default; with currencies each price carries its currency; USD only for an own English entry at Hobby', async () => {
  const { a, sync, add, item } = await setup();
  await add({ language: 'de' }); await sync();
  expect(await catalogPrices(a, [item.id], { now: NOW })).toEqual(new Map([[item.id, [expect.objectContaining({ variant: 'plain', minor: 1234, currency: 'EUR' })]]]));
  expect((await catalogPrices(a, [item.id], { now: NOW, currencies: ['EUR', 'USD'] })).get(item.id)!.map(p => p.currency)).toEqual(['EUR']);
  await add({ language: 'en' }); await sync();
  expect((await catalogPrices(a, [item.id], { now: NOW, currencies: ['EUR', 'USD'] })).get(item.id)).toEqual([
    expect.objectContaining({ variant: 'plain', minor: 1234, currency: 'EUR' }), expect.objectContaining({ variant: 'plain', minor: 3950, currency: 'USD', source: 'tcgcsv' })]);
});

// Plan Preise T4.7a: Liste je Kontowährung, sortiert nach der ersten Kontowährung; Differenz nur in der Kaufpreiswährung.
test('entry list: one value per account currency, sorted by the main currency; difference only in the purchase currency', async () => {
  const { a, db, item, sync, add } = await setup();
  db.insert(catalogItem).values({ ...item, id: 'card-b', number: '2', numberKey: '2', slug: 'b' }).run();
  const market = await add({ purchaseMinor: 1000 });
  const bought = await add({ itemId: 'card-b', purchaseMinor: 2000 });
  await sync();
  await setAccountCurrenciesAsync(a, ['EUR', 'USD']);
  const eur = await listEntryRows(a, { kind: 'card', sort: 'value' }, { now: NOW });
  // EUR: Kaufpreis-Ersatz 20,00 € vor Markt 12,34 €; USD je Posten daneben, nie addiert.
  expect(eur.rows.map(r => [r.id, r.valueMinor])).toEqual([[bought.id, 2000], [market.id, 1234]]);
  expect(eur.rows[1].values).toEqual([
    expect.objectContaining({ currency: 'EUR', basis: 'market', valueMinor: 1234, differenceMinor: 234 }),
    expect.objectContaining({ currency: 'USD', basis: 'market', valueMinor: 3950, differenceMinor: null }),
  ]);
  expect(eur.rows[0].values.map(v => [v.currency, v.valueMinor])).toEqual([['EUR', 2000], ['USD', null]]);
  expect(eur.rows[0].purchaseCurrency).toBe('EUR');
  await setAccountCurrenciesAsync(a, ['USD']);
  const usd = await listEntryRows(a, { kind: 'card', sort: 'value' }, { now: NOW });
  expect(usd.rows.map(r => [r.id, r.valueMinor])).toEqual([[market.id, 3950], [bought.id, null]]);
  expect(usd.rows[0].values.map(v => v.currency)).toEqual(['USD']);
});

// Gegenlesen PR #51, high 1 (Spec §7.3): ein Schlüssel, den später ein zweites Objekt trägt, ist mehrdeutig. Der schon gespeicherte
// Preis gilt dann für keines der Objekte, weder in Summen noch in Katalogpreisen (auch fremd bei Sammler) noch im Verlauf.
test('an ambiguous USD key gives no market value anywhere, even from a stored price', async () => {
  const { a, db, item, sync, add } = await setup();
  await add({ purchaseMinor: 1000, purchaseCurrency: 'USD' }); await sync();
  expect((await collectionValue(a, {}, { now: NOW })).byCurrency.USD.entries[0]).toMatchObject({ basis: 'market', minor: 3950 });
  db.insert(catalogItem).values({ ...item, id: 'card-b', number: '2', numberKey: '2', slug: 'b' }).run();
  db.insert(catalogPriceKey).values({ itemId: 'card-b', variant: 'plain', source: 'tcgcsv', externalId: '485360:Normal', field: 'marketPrice' }).run();
  const value = await collectionValue(a, {}, { now: NOW });
  expect(value.byCurrency.USD.entries[0]).toMatchObject({ basis: 'purchase', minor: 1000, source: null });
  expect(value.byCurrency.EUR.entries[0]).toMatchObject({ basis: 'market', minor: 1234 });
  setPriceProfileSync(db, 'collector');
  const prices = await catalogPrices(a, [item.id, 'card-b'], { now: NOW, currencies: ['EUR', 'USD'] });
  expect([...prices.values()].flat().filter(p => p.currency === 'USD')).toEqual([]);
  expect(itemPriceHistory(a, item.id, 'plain', { now: NOW, timezone: 'UTC' })!.series.map(s => s.source)).not.toContain('tcgcsv');
});

// Gegenlesen PR #51, medium 4 (Spec §7.3): der Verlauf am Posten folgt seiner Sprache; ein deutscher Posten zeigt keine USD-Reihe,
// auch bei Pro oder wenn ein englischer Posten derselben Kombination existiert.
test('the history at an entry follows its language: a German entry gets no USD series', async () => {
  const { a, db, item, sync, add } = await setup();
  setPriceProfileSync(db, 'pro');
  await add({ language: 'de' }); await sync();
  const history = itemPriceHistory(a, item.id, 'plain', { now: NOW, timezone: 'UTC' })!;
  expect(history.series.map(s => s.source)).toContain('tcgcsv');
  expect(historyForLanguage(history, 'de')!.series.map(s => s.source)).toEqual(['demo-source']);
  expect(historyForLanguage(history, 'en')!.series.map(s => s.source)).toEqual(history.series.map(s => s.source));
  expect(historyForLanguage(null, 'de')).toBeNull();
});
