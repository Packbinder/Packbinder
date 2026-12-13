import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { card, moduleFixture, setRecord } from '../../../tests/helpers/catalog';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { applyBatch, createApplyRun } from '../catalog/apply';
import { openPriceFileWrite, pricesDirFor } from '../db/prices/file';
import { catalogGame, catalogItem, catalogPriceKey } from '../db/schema/catalog';
import { collectionEntry } from '../db/schema/collection';
import { setAccountCurrenciesSync } from './currency';
import { withReferences } from './references';
import { monthMovers } from './review';
import { beginImport } from './store/import';
import { markGlobalMigrated } from './store/markers';
import { setPriceProfileSync, type PriceProfile } from './visibility';
import { setSourceEnabled } from '../settings';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());
const FROM = '2026-10-01'; const TO = '2026-10-31'; const TODAY = '2026-11-02';
const EARLY = '2026-09-01T00:00:00.000Z';

// Spec Rückblick §4 „Top und Flop“: Veränderung je Stück × Menge zwischen Monatsanfang und -ende, dieselbe Währung und Quelle.
async function setup(profile: PriceProfile = 'pro') {
  const d = await collectionDb(tmp(), cleanup);
  setPriceProfileSync(d.db, profile); markGlobalMigrated(d.db, new Date(`${FROM}T00:00:00Z`));
  const numbers = [1, 2, 3, 4, 5, 6, 7];
  applyBatch(d.db, createApplyRun(moduleFixture, { now: new Date('2026-09-01T12:00:00Z') }), [setRecord, ...numbers.map(n => card({ number: `m${n}`, nameEn: `Mover ${n}`, nameDe: `Beweger ${n}`, variants: ['plain', 'reverse'], sourceKeys: [{ source: 'demo-source', externalId: `mover-${n}` }],
    priceKeys: [{ variant: 'plain', source: 'cardmarket', externalId: `c${n}`, field: 'trend' }, { variant: 'plain', source: 'tcgcsv', externalId: `u${n}`, field: 'marketPrice' }] }))]);
  const item = (n: number) => d.db.select().from(catalogItem).where(eq(catalogItem.number, `m${n}`)).get()!.id;
  let e = 0;
  const own = (itemId: string, patch: Partial<typeof collectionEntry.$inferInsert> = {}) => { const id = `e${++e}`; d.db.insert(collectionEntry).values({ id, userId: 'a', itemId, quantity: 1, language: 'en', variant: 'plain', condition: 'NM', ownedSince: EARLY, createdAt: 'now', updatedAt: 'now', ...patch }).run(); return id; };
  const file = openPriceFileWrite(pricesDirFor(d.db), 'demo-game'); cleanup(() => file.close());
  const publish = (source: string, day: string, rows: Record<string, Record<string, number>>, extra: { currency?: string; references?: boolean } = {}) => {
    const references = new Map([['trend', { base: 'avg30', confirm: 'avg7' }]]);
    const scope = Object.keys(rows).flatMap(externalId => [...new Set(['trend', 'marketPrice'].filter(f => f in rows[externalId]))].map(field => ({ externalId, field, history: true })));
    const job = beginImport(file, { source, ...(extra.currency ? { currency: extra.currency } : {}), scope: extra.references ? withReferences(scope, references) : scope, ...(extra.references ? { outliers: { references, threshold: 0.5 } } : {}) });
    for (const [externalId, fields] of Object.entries(rows)) job.add(externalId, fields);
    job.commit({ day, now: new Date(`${day}T06:41:00Z`), dataCreatedAt: null });
  };
  const movers = (ctx = d.a) => monthMovers(ctx, '2026-10', { today: TODAY, timezone: 'UTC' });
  return { ...d, item, own, publish, movers };
}

test('top and flop rank by amount over cards and sealed, with quantity, at most three each, and name the source', async () => {
  const d = await setup();
  const ids = [1, 2, 3, 4, 5].map(n => d.own(d.item(n)));
  d.db.update(collectionEntry).set({ quantity: 3 }).where(eq(collectionEntry.id, ids[0])).run();
  d.db.insert(catalogPriceKey).values({ itemId: 'sealed-item', variant: '', source: 'cardmarket', externalId: 'box', field: 'trend' }).run();
  const box = d.own('sealed-item', { variant: null, condition: 'sealed' });
  d.publish('cardmarket', FROM, { c1: { trend: 1 }, c2: { trend: 2 }, c3: { trend: 3 }, c4: { trend: 4 }, c5: { trend: 5 }, box: { trend: 40 } });
  d.publish('cardmarket', TO, { c1: { trend: 2 }, c2: { trend: 2.5 }, c3: { trend: 3 }, c4: { trend: 3 }, c5: { trend: 1 }, box: { trend: 50 } });
  const { byCurrency, sources } = await d.movers();
  expect(byCurrency.EUR.top.map(m => [m.entryId, m.changeMinor])).toEqual([[box, 1000], [ids[0], 300], [ids[1], 50]]);
  expect(byCurrency.EUR.flop.map(m => [m.entryId, m.changeMinor])).toEqual([[ids[4], -400], [ids[3], -100]]);
  expect(byCurrency.EUR.top[1]).toMatchObject({ fromMinor: 100, toMinor: 200, percent: 100, quantity: 3, source: 'cardmarket', kind: 'card', nameEn: 'Mover 1', nameDe: 'Beweger 1', number: 'm1' });
  expect(sources).toEqual([{ source: 'cardmarket', currency: 'EUR', priceDay: TO }]);
});

test('only entries owned at the start of the month with a price on both days', async () => {
  const d = await setup();
  const early = d.own(d.item(1));
  d.own(d.item(2), { ownedSince: '2026-10-02T00:00:00.000Z' });
  d.own(d.item(3));
  d.own(d.item(4));
  d.own(d.item(5), { status: 'sold', statusAt: '2026-10-15' });
  d.publish('cardmarket', FROM, { c1: { trend: 1 }, c2: { trend: 1 }, c3: { trend: 1 }, c5: { trend: 1 } });
  d.publish('cardmarket', TO, { c1: { trend: 2 }, c2: { trend: 2 }, c4: { trend: 2 }, c5: { trend: 2 } });
  const { byCurrency } = await d.movers();
  expect(byCurrency.EUR.top.map(m => m.entryId)).toEqual([early]);
});

test('a change of source within the month excludes the entry', async () => {
  const d = await setup();
  d.db.insert(catalogPriceKey).values([{ itemId: 'sealed-item', variant: '', source: 'cardmarket', externalId: 'box', field: 'trend' }, { itemId: 'sealed-item', variant: '', source: 'demo-source', externalId: 'box-alt', field: 'trend' }]).run();
  const stays = d.own(d.item(1));
  d.own('sealed-item', { variant: null, condition: 'sealed' });
  // Am Monatsanfang nur die zweite Quelle, am Ende die erste: zwei Zahlen, aber kein Vergleich.
  d.publish('demo-source', FROM, { 'box-alt': { trend: 10 } });
  d.publish('cardmarket', FROM, { c1: { trend: 1 } });
  d.publish('cardmarket', TO, { box: { trend: 90 }, c1: { trend: 2 } });
  const { byCurrency } = await d.movers();
  expect(byCurrency.EUR.top.map(m => m.entryId)).toEqual([stays]);
});

test('held outliers count with their admitted value, like the collection value', async () => {
  const d = await setup();
  const id = d.own(d.item(1));
  d.publish('cardmarket', FROM, { c1: { trend: 1, avg30: 1, avg7: 1 } }, { references: true });
  // Rohwert 10 €, gehalten; gezählt 1,50 € aus dem 7-Tage-Schnitt.
  d.publish('cardmarket', TO, { c1: { trend: 10, avg30: 1, avg7: 1.5 } }, { references: true });
  expect((await d.movers()).byCurrency.EUR.top).toMatchObject([{ entryId: id, fromMinor: 100, toMinor: 150, changeMinor: 50 }]);
});

test('currencies stay apart; another account and a switched-off game see nothing', async () => {
  const d = await setup();
  await setSourceEnabled(d.a, 'tcgcsv', true); setAccountCurrenciesSync(d.a, ['EUR', 'USD']);
  const id = d.own(d.item(1));
  d.publish('cardmarket', FROM, { c1: { trend: 1 } }); d.publish('cardmarket', TO, { c1: { trend: 2 } });
  d.publish('tcgcsv', FROM, { u1: { marketPrice: 5 } }, { currency: 'USD' }); d.publish('tcgcsv', TO, { u1: { marketPrice: 4 } }, { currency: 'USD' });
  const { byCurrency } = await d.movers();
  expect(byCurrency.EUR).toMatchObject({ top: [{ entryId: id, changeMinor: 100, source: 'cardmarket' }], flop: [] });
  expect(byCurrency.USD).toMatchObject({ top: [], flop: [{ entryId: id, changeMinor: -100, source: 'tcgcsv' }] });
  expect((await d.movers(d.b)).byCurrency.EUR).toEqual({ top: [], flop: [] });
  d.db.update(catalogGame).set({ enabled: false }).where(eq(catalogGame.id, 'demo-game')).run();
  expect((await d.movers()).byCurrency.EUR).toEqual({ top: [], flop: [] });
});

test('the running month compares up to today; a day without a change is neither top nor flop', async () => {
  const d = await setup();
  d.own(d.item(1));
  d.publish('cardmarket', '2026-11-01', { c1: { trend: 1 } });
  expect((await monthMovers(d.a, '2026-11', { today: '2026-11-01', timezone: 'UTC' })).byCurrency.EUR).toEqual({ top: [], flop: [] });
  d.publish('cardmarket', '2026-11-02', { c1: { trend: 2 } });
  expect((await monthMovers(d.a, '2026-11', { today: TODAY, timezone: 'UTC' })).byCurrency.EUR.top).toHaveLength(1);
});

test('profile collector counts the market value only from the first own fetch after the start of ownership', async () => {
  const d = await setup('collector');
  const before = d.own(d.item(1), { ownedSince: '2026-09-30T00:00:00.000Z' });
  const sameDay = d.own(d.item(2), { ownedSince: '2026-10-01T00:00:00.000Z' });
  // Besitz am Monatsanfang, aber nach dem Abruf um 06:41 UTC: Der Stand des Tages gilt für dieses Konto noch nicht, also kein Vergleich.
  d.own(d.item(3), { ownedSince: '2026-10-01T12:00:00.000Z' });
  d.publish('cardmarket', FROM, { c1: { trend: 1 }, c2: { trend: 1 }, c3: { trend: 1 } });
  d.publish('cardmarket', TO, { c1: { trend: 2 }, c2: { trend: 2 }, c3: { trend: 2 } });
  expect((await d.movers()).byCurrency.EUR.top.map(m => m.entryId).sort()).toEqual([before, sameDay].sort());
});
