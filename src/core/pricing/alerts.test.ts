import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { card, moduleFixture, setRecord } from '../../../tests/helpers/catalog';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { applyBatch, createApplyRun } from '../catalog/apply';
import { openPriceFileWrite, pricesDirFor } from '../db/prices/file';
import { catalogGame, catalogItem, catalogPriceKey } from '../db/schema/catalog';
import { collectionEntry } from '../db/schema/collection';
import { exportCollection } from '../exchange/export';
import { restoreCollection } from '../exchange/restore';
import { setSourceEnabled } from '../settings';
import { getPriceAlertSettings, priceAlerts, PRICE_ALERT_DEFAULTS, savePriceAlertSettings } from './alerts';
import { setAccountCurrenciesSync } from './currency';
import { beginImport } from './store/import';
import { markGlobalMigrated } from './store/markers';
import * as value from './value';
import { saveValueRules } from './value-rules';
import { setPriceProfileSync, type PriceProfile } from './visibility';

// Ohne Schalter darf keine Berechnung laufen: die echte Funktion, aber als Spion.
vi.mock('./value', async original => { const actual = await original<typeof import('./value')>(); return { ...actual, marketCompareSync: vi.fn(actual.marketCompareSync), admittedCatalogUnitsSync: vi.fn(actual.admittedCatalogUnitsSync) }; });

const tmp = useTmpDir(); const cleanup = useCleanup();
beforeEach(() => { vi.mocked(value.marketCompareSync).mockClear(); vi.mocked(value.admittedCatalogUnitsSync).mockClear(); });
afterEach(() => vi.unstubAllEnvs());
const TODAY = '2026-11-02'; const FROM = '2026-10-26';
const EARLY = '2026-09-01T00:00:00.000Z';

async function setup(profile: PriceProfile = 'pro', settings: { on?: boolean; percent?: number; minMinor?: number } = {}) {
  const d = await collectionDb(tmp(), cleanup);
  setPriceProfileSync(d.db, profile); markGlobalMigrated(d.db, new Date('2026-09-01T00:00:00Z'));
  const numbers = [1, 2, 3, 4, 5, 6, 7, 8];
  applyBatch(d.db, createApplyRun(moduleFixture, { now: new Date('2026-09-01T12:00:00Z') }), [setRecord, ...numbers.map(n => card({ number: `m${n}`, nameEn: `Mover ${n}`, nameDe: `Beweger ${n}`, variants: ['plain', 'reverse'], sourceKeys: [{ source: 'demo-source', externalId: `mover-${n}` }],
    priceKeys: [{ variant: 'plain', source: 'cardmarket', externalId: `c${n}`, field: 'trend' }, { variant: 'plain', source: 'tcgcsv', externalId: `u${n}`, field: 'marketPrice' }] }))]);
  const item = (n: number) => d.db.select().from(catalogItem).where(eq(catalogItem.number, `m${n}`)).get()!.id;
  let e = 0;
  const own = (itemId: string, patch: Partial<typeof collectionEntry.$inferInsert> = {}) => { const id = `e${++e}`; d.db.insert(collectionEntry).values({ id, userId: 'a', itemId, quantity: 1, language: 'en', variant: 'plain', condition: 'NM', ownedSince: EARLY, createdAt: 'now', updatedAt: 'now', ...patch }).run(); return id; };
  const file = openPriceFileWrite(pricesDirFor(d.db), 'demo-game'); cleanup(() => file.close());
  const publish = (source: string, day: string, rows: Record<string, Record<string, number>>, extra: { currency?: string } = {}) => {
    const scope = Object.keys(rows).flatMap(externalId => Object.keys(rows[externalId]).map(field => ({ externalId, field, history: true })));
    const job = beginImport(file, { source, ...(extra.currency ? { currency: extra.currency } : {}), scope });
    for (const [externalId, fields] of Object.entries(rows)) job.add(externalId, fields);
    job.commit({ day, now: new Date(`${day}T06:41:00Z`), dataCreatedAt: null });
  };
  await savePriceAlertSettings(d.a, { on: true, percent: 20, minMinor: 100, ...settings });
  const alerts = (ctx = d.a) => priceAlerts(ctx, { today: TODAY, timezone: 'UTC' });
  return { ...d, item, own, publish, alerts };
}

test('the setting defaults to off with 20 percent and 1.00, and validates its bounds', async () => {
  const d = await collectionDb(tmp(), cleanup);
  expect(PRICE_ALERT_DEFAULTS).toEqual({ on: false, percent: 20, minMinor: 100 });
  expect(await getPriceAlertSettings(d.a)).toEqual({ on: false, percent: 20, minMinor: 100 });
  await savePriceAlertSettings(d.a, { on: true, percent: 5, minMinor: 1 });
  expect(await getPriceAlertSettings(d.a)).toEqual({ on: true, percent: 5, minMinor: 1 });
  expect(await getPriceAlertSettings(d.b)).toEqual({ on: false, percent: 20, minMinor: 100 });
  for (const percent of [4, 501, 20.5, Number.NaN]) await expect(savePriceAlertSettings(d.a, { on: true, percent, minMinor: 100 })).rejects.toMatchObject({ body: { code: 'INVALID_ALERT_PERCENT' } });
  for (const minMinor of [0, 10_000_001, 1.5, Number.NaN]) await expect(savePriceAlertSettings(d.a, { on: true, percent: 20, minMinor })).rejects.toMatchObject({ body: { code: 'INVALID_ALERT_MIN' } });
  expect(await getPriceAlertSettings(d.a)).toEqual({ on: true, percent: 5, minMinor: 1 });
});

test('switched off: nothing is calculated, nothing is reported, and values stay the same', async () => {
  const d = await setup('pro', { on: false });
  d.own(d.item(1));
  d.publish('cardmarket', FROM, { c1: { trend: 10 } }); d.publish('cardmarket', TODAY, { c1: { trend: 20 } });
  const off = await value.collectionValue(d.a);
  await expect(d.alerts()).resolves.toMatchObject({ on: false, count: 0, byCurrency: {} });
  expect(value.marketCompareSync).not.toHaveBeenCalled();
  expect(value.admittedCatalogUnitsSync).not.toHaveBeenCalled();
  await savePriceAlertSettings(d.a, { on: true, percent: 20, minMinor: 100 });
  await expect(d.alerts()).resolves.toMatchObject({ on: true, count: 1 });
  expect(value.marketCompareSync).toHaveBeenCalled();
  expect(await value.collectionValue(d.a)).toEqual(off);
});

test('exactly at both limits gives a hint; missing one of them does not; both directions, per piece and sorted by amount', async () => {
  const d = await setup();
  const atBoth = d.own(d.item(1), { quantity: 4 }); // 5,00 → 6,00: genau 20 % und genau 1,00, Menge zählt nicht.
  d.own(d.item(2));                                 // 5,00 → 5,99: Prozent 19,8, Betrag darunter.
  d.own(d.item(3));                                 // 1,00 → 1,50: 50 %, aber nur 0,50.
  d.own(d.item(4));                                 // 100,00 → 110,00: 10,00, aber nur 10 %.
  const bigger = d.own(d.item(5));                  // 10,00 → 20,00.
  const down = d.own(d.item(6));                    // 5,00 → 4,00: genau −20 % und −1,00.
  const fall = d.own(d.item(7));                    // 50,00 → 10,00.
  d.own(d.item(8));                                 // 5,00 → 4,01: knapp vorbei nach unten.
  d.publish('cardmarket', FROM, { c1: { trend: 5 }, c2: { trend: 5 }, c3: { trend: 1 }, c4: { trend: 100 }, c5: { trend: 10 }, c6: { trend: 5 }, c7: { trend: 50 }, c8: { trend: 5 } });
  d.publish('cardmarket', TODAY, { c1: { trend: 6 }, c2: { trend: 5.99 }, c3: { trend: 1.5 }, c4: { trend: 110 }, c5: { trend: 20 }, c6: { trend: 4 }, c7: { trend: 10 }, c8: { trend: 4.01 } });
  const view = await d.alerts();
  expect(view).toMatchObject({ on: true, count: 4, from: FROM, to: TODAY });
  expect(view.byCurrency.EUR.up.map(a => [a.entryId, a.changeMinor])).toEqual([[bigger, 1000], [atBoth, 100]]);
  expect(view.byCurrency.EUR.down.map(a => [a.entryId, a.changeMinor])).toEqual([[fall, -4000], [down, -100]]);
  expect(view.byCurrency.EUR.up[1]).toMatchObject({ fromMinor: 500, toMinor: 600, percent: 20, kind: 'card', nameEn: 'Mover 1', nameDe: 'Beweger 1', number: 'm1', source: 'cardmarket' });
  expect(view.byCurrency.EUR.down[1].percent).toBe(-20);
  expect(view.sources).toEqual([{ source: 'cardmarket', currency: 'EUR', priceDay: TODAY }]);
});

test('the limits of the account apply: a stricter setting drops the hint', async () => {
  const d = await setup('pro', { percent: 25, minMinor: 100 });
  d.own(d.item(1));
  d.publish('cardmarket', FROM, { c1: { trend: 10 } }); d.publish('cardmarket', TODAY, { c1: { trend: 12 } });
  expect((await d.alerts()).count).toBe(0);
  await savePriceAlertSettings(d.a, { on: true, percent: 20, minMinor: 201 });
  expect((await d.alerts()).count).toBe(0);
  await savePriceAlertSettings(d.a, { on: true, percent: 20, minMinor: 200 });
  expect((await d.alerts()).count).toBe(1);
});

test('a change of source gives no hint', async () => {
  const d = await setup();
  d.db.insert(catalogPriceKey).values([{ itemId: 'sealed-item', variant: '', source: 'cardmarket', externalId: 'box', field: 'trend' }, { itemId: 'sealed-item', variant: '', source: 'demo-source', externalId: 'box-alt', field: 'trend' }]).run();
  d.own('sealed-item', { variant: null, condition: 'sealed' });
  d.publish('demo-source', FROM, { 'box-alt': { trend: 10 } });
  d.publish('cardmarket', TODAY, { box: { trend: 90 } });
  expect((await d.alerts()).count).toBe(0);
});

test('no price within the allowed age: no hint, never as 0; an older allowed price on a missing day gives one', async () => {
  const d = await setup();
  const allowed = d.own(d.item(1));
  d.own(d.item(2));
  // Am Stichtag kein Abruf: c1 hat einen Stand von vor zwei Tagen; c2 ist älter als das erlaubte Alter (7 Tage), also am Stichtag ohne Wert.
  d.publish('cardmarket', '2026-10-18', { c2: { trend: 5 } });
  d.publish('cardmarket', '2026-10-24', { c1: { trend: 5 } });
  d.publish('cardmarket', TODAY, { c1: { trend: 10 }, c2: { trend: 10 } });
  const { byCurrency, count } = await d.alerts();
  expect(count).toBe(1);
  expect(byCurrency.EUR.up).toMatchObject([{ entryId: allowed, fromMinor: 500, toMinor: 1000 }]);
});

test('only entries owned on the first day; opened, sold and ordered entries are missing', async () => {
  const d = await setup();
  const owned = d.own(d.item(1));
  const sameDay = d.own(d.item(2), { ownedSince: `${FROM}T23:00:00.000Z` });
  d.own(d.item(3), { ownedSince: '2026-10-27T00:00:00.000Z' });
  d.own(d.item(4), { status: 'sold', statusAt: '2026-10-30' });
  d.own(d.item(5), { status: 'ordered', statusAt: '2026-10-30' });
  d.db.insert(catalogPriceKey).values({ itemId: 'sealed-item', variant: '', source: 'cardmarket', externalId: 'box', field: 'trend' }).run();
  d.own('sealed-item', { variant: null, condition: 'sealed', status: 'opened', statusAt: '2026-10-30' });
  const prices = (trend: number) => ({ c1: { trend }, c2: { trend }, c3: { trend }, c4: { trend }, c5: { trend }, box: { trend } });
  d.publish('cardmarket', FROM, prices(5)); d.publish('cardmarket', TODAY, prices(10));
  expect((await d.alerts()).byCurrency.EUR.up.map(a => a.entryId).sort()).toEqual([owned, sameDay].sort());
});

test('currencies stay apart and are never added; another account and a switched-off game see nothing', async () => {
  const d = await setup();
  await setSourceEnabled(d.a, 'tcgcsv', true); setAccountCurrenciesSync(d.a, ['EUR', 'USD']);
  const id = d.own(d.item(1));
  d.publish('cardmarket', FROM, { c1: { trend: 5 } }); d.publish('cardmarket', TODAY, { c1: { trend: 10 } });
  d.publish('tcgcsv', FROM, { u1: { marketPrice: 50 } }, { currency: 'USD' }); d.publish('tcgcsv', TODAY, { u1: { marketPrice: 40 } }, { currency: 'USD' });
  const view = await d.alerts();
  expect(view.count).toBe(2);
  expect(view.byCurrency.EUR).toMatchObject({ up: [{ entryId: id, changeMinor: 500, source: 'cardmarket' }], down: [] });
  expect(view.byCurrency.USD).toMatchObject({ up: [], down: [{ entryId: id, changeMinor: -1000, source: 'tcgcsv' }] });
  await savePriceAlertSettings(d.b, { on: true, percent: 20, minMinor: 100 });
  expect((await d.alerts(d.b)).count).toBe(0);
  d.db.update(catalogGame).set({ enabled: false }).where(eq(catalogGame.id, 'demo-game')).run();
  expect((await d.alerts()).count).toBe(0);
});

test('discount and grading work as on the way to the value; a first value of 0 after rounding gives no hint', async () => {
  const d = await setup();
  const raw = d.own(d.item(1), { condition: 'PO' });
  const graded = d.own(d.item(2), { condition: 'PO', gradeCompany: 'PSA', gradeLabel: '9' });
  d.own(d.item(3), { condition: 'PO' });
  // 25 % bei PO: 10,00 → 2,50, 20,00 → 5,00. Das Grading lässt den Zustand aus. 0,01 × 25 % rundet auf 0: keine Prozentbasis.
  d.publish('cardmarket', FROM, { c1: { trend: 10 }, c2: { trend: 10 }, c3: { trend: 0.01 } });
  d.publish('cardmarket', TODAY, { c1: { trend: 20 }, c2: { trend: 20 }, c3: { trend: 100 } });
  await savePriceAlertSettings(d.a, { on: true, percent: 20, minMinor: 100 });
  await saveValueRules(d.a, { on: true, conditions: { PO: 25 }, languages: {} });
  const { byCurrency } = await d.alerts();
  expect(byCurrency.EUR.up.map(a => [a.entryId, a.fromMinor, a.toMinor])).toEqual([[graded, 1000, 2000], [raw, 250, 500]]);
});

test('profile hobby: own entries have a history, so the hint works there too', async () => {
  const d = await setup('hobby');
  const id = d.own(d.item(1));
  d.publish('cardmarket', FROM, { c1: { trend: 5 } }); d.publish('cardmarket', TODAY, { c1: { trend: 10 } });
  expect((await d.alerts()).byCurrency.EUR.up).toMatchObject([{ entryId: id, changeMinor: 500 }]);
});

// Spec Preis-Hinweise §3: Einstellung im Export, ältere Exporte bleiben lesbar und lassen die Einstellung des Kontos stehen.
test('export and restore carry the setting; an older export leaves it alone; invalid values are rejected', async () => {
  const d = await collectionDb(tmp(), cleanup);
  await savePriceAlertSettings(d.a, { on: true, percent: 35, minMinor: 250 });
  const file = await exportCollection(d.a);
  expect(file.priceAlerts).toEqual({ on: true, percent: 35, minMinor: 250 });
  await expect(restoreCollection(d.b, JSON.stringify({ ...file, priceAlerts: { ...file.priceAlerts, percent: 4 } }))).rejects.toMatchObject({ body: { code: 'INVALID_EXPORT' } });
  await expect(restoreCollection(d.b, JSON.stringify({ ...file, priceAlerts: { ...file.priceAlerts, minMinor: 0 } }))).rejects.toMatchObject({ body: { code: 'INVALID_EXPORT' } });
  await expect(restoreCollection(d.b, JSON.stringify(file))).resolves.toEqual({ warnings: [] });
  expect(await getPriceAlertSettings(d.b)).toEqual({ on: true, percent: 35, minMinor: 250 });
  await savePriceAlertSettings(d.c, { on: true, percent: 40, minMinor: 300 });
  const older = structuredClone(file); delete older.priceAlerts;
  await expect(restoreCollection(d.c, JSON.stringify(older))).resolves.toEqual({ warnings: [] });
  expect(await getPriceAlertSettings(d.c)).toEqual({ on: true, percent: 40, minMinor: 300 });
});

test('price alerts reuse one timezone formatter across all possession dates', async () => {
  const d = await setup();
  for (let i = 1; i <= 20; i++) d.own(d.item(i % 8 + 1));
  const Original = Intl.DateTimeFormat;
  const formatter = vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function(locales, options) { return new Original(locales, options); });
  await d.alerts();
  expect(formatter.mock.calls.length).toBeLessThan(10);
  formatter.mockRestore();
});
