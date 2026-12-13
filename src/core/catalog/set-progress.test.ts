import { and, eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { card, catalogDb, moduleFixture, setRecord } from '../../../tests/helpers/catalog';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import type { UserContext } from '../auth/types';
import { openPriceFileWrite, pricesDirFor } from '../db/prices/file';
import { user } from '../db/schema/auth';
import { catalogGame, catalogItem, catalogPriceKey, catalogSet } from '../db/schema/catalog';
import { collectionEntry } from '../db/schema/collection';
import { priceFetch, pricePoint } from '../db/schema/pricing';
import { setAccountCurrenciesSync } from '../pricing/currency';
import { withReferences } from '../pricing/references';
import { beginImport } from '../pricing/store/import';
import { markGlobalMigrated } from '../pricing/store/markers';
import { setPriceProfileSync, type PriceProfile } from '../pricing/visibility';
import { setPriceOutlierThreshold, setSourceEnabled } from '../settings';
import { admittedCatalogUnitsSync, collectionValue } from '../pricing/value';
import { applyBatch, createApplyRun } from './apply';
import { catalogCards, catalogSets, setProgress } from './repo/browse';
// Wie der Kontoweg (`updateAccountProfile`), ohne Land und Sprache.
const setAccountCurrenciesAsync = async (ctx: Parameters<typeof setAccountCurrenciesSync>[0], currencies: unknown) => setAccountCurrenciesSync(ctx, currencies);
const tmp = useTmpDir(); const cleanup = useCleanup(); afterEach(() => vi.unstubAllEnvs());
const now = new Date('2026-10-22T12:00Z');
const DAY = '2026-10-22';

// Set-Fortschritt (Spec Set-Fortschritt Teil A): Karten und (Karte, Variante)-Paare, Kosten bis vollständig über den Summenmodus.
// Synthetisch: Karten 1…n mit Normal und Reverse, Preis-Schlüssel `c<n>` bei Cardmarket; Karte n+1 ist stillgelegt.
async function setup(n = 4) {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const db = await catalogDb(tmp(), cleanup);
  const at = new Date('2026-09-01T12:00:00Z');
  db.insert(user).values(['a', 'b'].map(id => ({ id, email: `${id}@example.test`, name: `Synthetic ${id}`, role: id === 'a' ? 'admin' : 'user', country: 'DE', createdAt: at, updatedAt: at }))).run();
  const cards = Array.from({ length: n + 1 }, (_, i) => card({ number: String(i + 1), nameEn: `Synthetic ${i + 1}`, variants: ['plain', 'reverse'],
    sourceKeys: [{ source: 'demo-source', externalId: `card-${i + 1}` }],
    priceKeys: [{ variant: 'plain', source: 'cardmarket', externalId: `c${i + 1}`, field: 'trend' }, { variant: 'reverse', source: 'cardmarket', externalId: `c${i + 1}`, field: 'trend-holo' },
      { variant: 'plain', source: 'tcgcsv', externalId: `u${i + 1}`, field: 'marketPrice' }] }));
  const run = createApplyRun(moduleFixture, { now: at });
  applyBatch(db, run, [setRecord]);
  for (let i = 0; i < cards.length; i += 500) applyBatch(db, run, cards.slice(i, i + 500));
  const set = db.select().from(catalogSet).get()!;
  const items = db.select().from(catalogItem).where(eq(catalogItem.setId, set.id)).all();
  const byNumber = (k: number) => items.find(i => i.number === String(k))!;
  db.update(catalogItem).set({ status: 'retired' }).where(eq(catalogItem.id, byNumber(n + 1).id)).run();
  const ctx = (id: string): UserContext => ({ userId: id, role: id === 'a' ? 'admin' : 'user', db });
  let e = 0;
  const own = (userId: string, k: number, variant: string, status: 'active' | 'sold' | 'opened' = 'active') => db.insert(collectionEntry).values({ id: `e-${userId}-${e++}`, userId,
    itemId: byNumber(k).id, quantity: 1, language: 'en', variant, condition: 'NM', status, createdAt: 'now', updatedAt: 'now' }).run();
  const prices = (rows: [string, string, number, string?][]) => {
    for (const source of new Set(rows.map(r => (r[3] === 'USD' ? 'tcgcsv' : 'cardmarket')))) db.insert(priceFetch).values({ source, gameId: 'demo-game', day: DAY, attemptedAt: 'now', status: 'ok' }).run();
    db.insert(pricePoint).values(rows.map(([externalId, field, valueMinor, currency = 'EUR']) => ({ source: currency === 'USD' ? 'tcgcsv' : 'cardmarket', externalId, field, currency, day: DAY, valueMinor }))).run();
  };
  const profile = (p: PriceProfile) => setPriceProfileSync(db, p);
  const progress = async (as = ctx('a')) => (await setProgress(as, { gameId: 'demo-game', setIds: [set.id] }, { now })).get(set.id);
  return { db, a: ctx('a'), b: ctx('b'), set, byNumber, own, prices, profile, progress };
}

// Preise: Karte 1 Normal 1 €, Reverse 3 €; Karte 2 Normal 5 €, Reverse 2 €; Karte 3 nur Normal 4 €; Karte 4 ohne Preis.
const STANDARD: [string, string, number][] = [['c1', 'trend', 100], ['c1', 'trend-holo', 300], ['c2', 'trend', 500], ['c2', 'trend-holo', 200], ['c3', 'trend', 400]];

test('cards and master set count only active entries; a retired card is not part of the set', async () => {
  const { a, own, progress, set } = await setup();
  own('a', 1, 'plain'); own('a', 1, 'plain'); own('a', 2, 'reverse', 'sold'); own('a', 3, 'reverse', 'opened');
  const result = await progress();
  expect(result).toMatchObject({ cards: { total: 4, owned: 1 }, master: { total: 8, owned: 1 } });
  // Gleiche Zählung wie die Set-Liste des Katalogs.
  expect(catalogSets(a, { gameId: 'demo-game' }).rows.find(r => r.id === set.id)).toMatchObject({ cards: 4, owned: 1 });
  own('a', 1, 'reverse'); own('a', 2, 'plain');
  expect(await progress()).toMatchObject({ cards: { total: 4, owned: 2 }, master: { total: 8, owned: 3 } });
});

test('costs to complete: cheapest priced variant per missing card, every missing variant in the master set, never 0 for missing prices', async () => {
  const { own, prices, profile, progress } = await setup();
  profile('collector'); prices(STANDARD);
  own('a', 1, 'plain'); own('a', 2, 'reverse', 'sold');
  expect((await progress())!.costs).toEqual({
    // Fehlend: Karte 2 (günstigste 2 €), Karte 3 (4 €), Karte 4 ohne Preis.
    // Quelle und Abrufstand der gezählten Stückpreise für die Fußzeile (Spec Preise §7.7b).
    cards: { EUR: { minor: 600, priced: 2, unpriced: 1, sources: [{ source: 'cardmarket', currency: 'EUR', priceDay: DAY }] } },
    // Fehlend: 1 Reverse 3 €, 2 Normal 5 €, 2 Reverse 2 €, 3 Normal 4 €; ohne Preis 3 Reverse, 4 Normal, 4 Reverse.
    master: { EUR: { minor: 1400, priced: 4, unpriced: 3, sources: [{ source: 'cardmarket', currency: 'EUR', priceDay: DAY }] } },
  });
});

test('nothing priced is no amount, a complete set costs nothing; a switched-off source gives no amount', async () => {
  const { a, own, prices, profile, progress } = await setup();
  profile('pro'); prices(STANDARD);
  await setSourceEnabled(a, 'cardmarket', false);
  expect((await progress())!.costs).toEqual({ cards: { EUR: { minor: null, priced: 0, unpriced: 4, sources: [] } }, master: { EUR: { minor: null, priced: 0, unpriced: 8, sources: [] } } });
  await setSourceEnabled(a, 'cardmarket', true);
  for (const k of [1, 2, 3, 4]) for (const v of ['plain', 'reverse']) own('a', k, v);
  expect((await progress())!.costs).toEqual({ cards: { EUR: { minor: null, priced: 0, unpriced: 0, sources: [] } }, master: { EUR: { minor: null, priced: 0, unpriced: 0, sources: [] } } });
});

test('hobby shows a hint code instead of an amount; the counts stay', async () => {
  const { own, prices, profile, progress } = await setup();
  profile('hobby'); prices(STANDARD); own('a', 1, 'plain');
  expect(await progress()).toEqual({ cards: { total: 4, owned: 1 }, master: { total: 8, owned: 1 }, costs: { hint: 'needs-collector' } });
});

test('each account currency is summed on its own; an ambiguous USD key gives no USD price', async () => {
  const { db, a, profile, progress, byNumber } = await setup();
  profile('collector');
  await setSourceEnabled(a, 'tcgcsv', true);
  await setAccountCurrenciesAsync(a, ['EUR', 'USD']);
  // USD liest nur die Preisdatei (der Altadapter kennt nur EUR).
  markGlobalMigrated(db, now);
  const file = openPriceFileWrite(pricesDirFor(db), 'demo-game'); cleanup(() => file.close());
  const load = (source: string, rows: [string, string, number][]) => {
    const job = beginImport(file, { source, currency: source === 'tcgcsv' ? 'USD' : 'EUR', scope: rows.map(([externalId, field]) => ({ externalId, field, history: true })) });
    for (const [externalId, field, minor] of rows) job.add(externalId, { [field]: minor / 100 });
    job.commit({ day: DAY, now: new Date(`${DAY}T06:41:00Z`), dataCreatedAt: null });
  };
  load('cardmarket', STANDARD); load('tcgcsv', [['u4', 'marketPrice', 999], ['u1', 'marketPrice', 50]]);
  expect((await progress())!.costs).toMatchObject({ cards: { EUR: { minor: 700, priced: 3, unpriced: 1, sources: [{ source: 'cardmarket', currency: 'EUR', priceDay: DAY }] },
    USD: { minor: 1049, priced: 2, unpriced: 2, sources: [{ source: 'tcgcsv', currency: 'USD', priceDay: DAY }] } } });
  // Derselbe TCGCSV-Schlüssel an Karte 4 und Karte 3: mehrdeutig, also für keine der beiden ein USD-Preis.
  db.update(catalogPriceKey).set({ externalId: 'u4' }).where(and(eq(catalogPriceKey.itemId, byNumber(3).id), eq(catalogPriceKey.source, 'tcgcsv'))).run();
  expect((await progress())!.costs).toMatchObject({ cards: { USD: { minor: 50, priced: 1, unpriced: 3 } } });
});

test.each(['pro', 'collector'] as const)('a held outlier counts with its admitted value (%s)', async p => {
  const { db, profile, progress } = await setup();
  profile(p); markGlobalMigrated(db, now);
  const references = new Map([['trend', { base: 'avg30', confirm: 'avg7' }]]);
  const file = openPriceFileWrite(pricesDirFor(db), 'demo-game'); cleanup(() => file.close());
  const scope = withReferences(['c1', 'c2', 'c3', 'c4'].map(externalId => ({ externalId, field: 'trend', history: p === 'pro' })), references);
  const job = beginImport(file, { source: 'cardmarket', scope, outliers: { references, threshold: 0.5 } });
  // Karte 2: Rohwert 10 €, avg7 1,10 € → gehalten, gezählt 1,10 €; Karte 1: 1 € ohne Auffälligkeit.
  job.add('c1', { trend: 1, avg30: 1, avg7: 1 }); job.add('c2', { trend: 10, avg30: 1, avg7: 1.1 });
  job.commit({ day: DAY, now: new Date(`${DAY}T06:41:00Z`), dataCreatedAt: null });
  expect((await progress())!.costs).toMatchObject({ cards: { EUR: { minor: 210, priced: 2, unpriced: 2 } } });
});

// Befund Gegenleser PR #75: Eine Schwellenänderung wirkt erst beim nächsten Import (Spec Preise §5); bis dahin zählen Summenmodus und
// `collectionValue` denselben Wert, nämlich mit der beim Abruf verwendeten Schwelle.
test('a new outlier threshold without a new import leaves the sum mode on the threshold of the import, like collectionValue', async () => {
  const { db, a, own, profile, byNumber } = await setup();
  profile('pro'); markGlobalMigrated(db, now);
  const references = new Map([['trend', { base: 'avg30', confirm: 'avg7' }]]);
  const file = openPriceFileWrite(pricesDirFor(db), 'demo-game'); cleanup(() => file.close());
  const job = beginImport(file, { source: 'cardmarket', scope: withReferences([{ externalId: 'c1', field: 'trend', history: true }], references), outliers: { references, threshold: 0.5 } });
  // Rohwert 2 €, Referenz 1 €: bei Schwelle 0,5 gehalten, gezählt 1 €; bei Schwelle 2 wäre er zugelassen.
  job.add('c1', { trend: 2, avg30: 1, avg7: 1 });
  job.commit({ day: DAY, now: new Date(`${DAY}T06:41:00Z`), dataCreatedAt: null });
  own('a', 1, 'plain');
  const both = async () => ({ value: (await collectionValue(a, {}, { now })).total.market.cardmarket?.minor,
    sum: admittedCatalogUnitsSync(a, [{ gameId: 'demo-game', itemId: byNumber(1).id, variant: 'plain' }], ['EUR'], { now })?.get(`${byNumber(1).id}\tplain`)?.get('EUR')?.minor });
  expect(await both()).toEqual({ value: 100, sum: 100 });
  await setPriceOutlierThreshold(a, 2);
  expect(await both()).toEqual({ value: 100, sum: 100 });
  // Ältere Datei ohne gespeicherte Schwelle: der Summenmodus nimmt die Instanzschwelle.
  file.prepare("DELETE FROM meta WHERE key = 'source:cardmarket:outlier_threshold'").run();
  expect((await both()).sum).toBe(200);
});

test('more than 500 cards: all of them are in the costs, read in batches', async () => {
  const n = 520;
  const { prices, profile, progress } = await setup(n);
  profile('collector');
  prices(Array.from({ length: n }, (_, i) => [`c${i + 1}`, 'trend', 100] as [string, string, number]));
  expect(await progress()).toMatchObject({ cards: { total: n, owned: 0 }, master: { total: 2 * n }, costs: { cards: { EUR: { minor: 100 * n, priced: n, unpriced: 0 } } } });
});

test('a switched-off game has no progress; the master filter lists cards with a missing variant and marks owned variants', async () => {
  const { db, a, own, progress, set, byNumber } = await setup();
  own('a', 1, 'plain'); own('a', 2, 'reverse', 'sold');
  const missing = catalogCards(a, { gameId: 'demo-game', setId: set.id, filter: 'missing' });
  expect(missing.rows.map(r => r.number)).toEqual(['2', '3', '4']);
  const master = catalogCards(a, { gameId: 'demo-game', setId: set.id, filter: 'missing', master: true });
  expect(master.rows.map(r => r.number)).toEqual(['1', '2', '3', '4']);
  expect(master.rows.map(r => r.ownedVariants)).toEqual([['plain'], [], [], []]);
  own('a', 1, 'reverse');
  expect(catalogCards(a, { gameId: 'demo-game', setId: set.id, filter: 'missing', master: true }).rows.map(r => r.number)).toEqual(['2', '3', '4']);
  expect(catalogCards(a, { gameId: 'demo-game', setId: set.id }).rows.find(r => r.id === byNumber(1).id)?.ownedVariants).toEqual(['plain', 'reverse']);
  db.update(catalogGame).set({ enabled: false }).where(eq(catalogGame.id, 'demo-game')).run();
  expect(await progress()).toBeUndefined();
});
