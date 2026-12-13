import { and, eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { priceViews } from '../../../tests/helpers/price-file';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { cardmarket } from '../../../modules/sources/cardmarket';
import { searchCatalogAndOwn, searchOwnEntries } from '../collection/repo/list';
import { addEntry, updateEntry } from '../collection/commands';
import { exportCollection } from '../exchange/export';
import { restoreCollection } from '../exchange/restore';
import { repointEntries } from '../userdata/instance/collection';
import { runInTransaction } from '../db/tx';
import { openPriceFileRead, pricesDirFor } from '../db/prices/file';
import { catalogItem, catalogPriceKey } from '../db/schema/catalog';
import { collectionSnapshot, priceFetch, pricePoint } from '../db/schema/pricing';
import { collectionEntry, ownProduct } from '../db/schema/collection';
import { syncPrices } from './import';
import { catalogPrices, collectionValue } from './value';
import { snapshotAll } from './snapshot';
import { itemHistories, itemPriceHistory, priceProfile, priceScope, priceVisibility, setPriceProfileSync, type PriceProfile } from './visibility';

// Spec Preise §2 und §9 „Nutzertrennung“: Profile Hobby, Sammler, Pro; Umfang des Imports und Sichtbarkeit je (Objekt, Variante).
const tmp = useTmpDir(); const cleanup = useCleanup(); afterEach(() => vi.unstubAllEnvs());
type Prices = Record<string, Record<string, number | null>>;
const at = (day: number, hour = 6) => `2026-11-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00.000Z`;

// Ein Objekt `card` mit Normal (`p1`/trend) und Reverse (`p1`/trend-holo), ein zweites `other` (`p2`/trend), das niemand besitzt.
async function instance() {
  const c = await collectionDb(tmp(), cleanup); const { db, item } = c;
  db.delete(catalogPriceKey).run(); db.update(catalogItem).set({ variants: ['plain', 'reverse'] }).run();
  db.insert(catalogItem).values({ ...item, id: 'other', number: 'o1', numberKey: 'o1', slug: 'synthetic-other', nameEn: 'Synthetic other', nameSearch: 'synthetic other' }).run();
  db.insert(catalogPriceKey).values([
    { itemId: item.id, variant: 'plain', source: 'cardmarket', externalId: 'p1', field: 'trend' },
    { itemId: item.id, variant: 'reverse', source: 'cardmarket', externalId: 'p1', field: 'trend-holo' },
    { itemId: 'other', variant: 'plain', source: 'cardmarket', externalId: 'p2', field: 'trend' },
  ]).run();
  let prices: Prices = {};
  const source = { ...cardmarket, async *priceGuide() { for (const [externalId, fields] of Object.entries(prices)) yield { externalId, fields }; }, priceGuideCreatedAt: () => '2026-11-01T02:00:00+0100' };
  const sync = async (day: number, next: Prices) => { prices = next; return syncPrices({ db, gameId: 'demo-game', now: new Date(at(day)), timezone: 'UTC', sources: [source], signal: new AbortController().signal }); };
  const own = (userId: string, variant: string, createdAt: string, itemId: string = item.id) => db.insert(collectionEntry)
    .values({ id: `${userId}-${itemId}-${variant}-${createdAt}`, userId, itemId, quantity: 1, language: 'en', condition: 'NM', variant, createdAt, updatedAt: createdAt, ownedSince: createdAt }).run();
  const drop = (userId: string, variant: string) => db.delete(collectionEntry).where(and(eq(collectionEntry.userId, userId), eq(collectionEntry.variant, variant), eq(collectionEntry.itemId, item.id))).run();
  const history = (userId: 'a' | 'b', variant: string, day: number, itemId: string = item.id) => itemPriceHistory(c[userId], itemId, variant, { now: new Date(at(day, 12)), timezone: 'UTC' });
  const profile = async (p: PriceProfile) => setPriceProfileSync(db, p);
  return { ...c, sync, own, drop, history, profile };
}
// Preise eines Tages: Normal und Reverse von p1, dazu p2; Durchschnitte gleich dem Wert (nie auffällig).
const day = (normal: number, reverse = 5, other = 7): Prices => ({ p1: { trend: normal, 'trend-holo': reverse, avg30: normal, avg7: normal }, p2: { trend: other, avg30: other, avg7: other } });

// Nur ein Admin wechselt das Profil: geprüft am echten Weg `changePriceProfile` (pricing/admin.test.ts).
test('the instance profile is hobby without a choice and only takes known profiles', async () => {
  const { db } = await instance();
  expect(priceProfile(db)).toBe('hobby');
  setPriceProfileSync(db, 'collector'); expect(priceProfile(db)).toBe('collector');
  expect(() => setPriceProfileSync(db, 'gold' as PriceProfile)).toThrow('BAD_REQUEST');
  expect(priceProfile(db)).toBe('collector');
  expect(['hobby', 'collector', 'pro'].map(p => priceVisibility(p as PriceProfile))).toEqual([
    { current: 'own', history: 'own' }, { current: 'all', history: 'own' }, { current: 'all', history: 'all' }]);
});

test('the import scope follows the profile: needed series with history, all current for collector, all history for pro', async () => {
  const { db, own } = await instance(); own('a', 'plain', at(1, 0));
  const scope = (p: PriceProfile) => [...priceScope(db, 'demo-game', 'cardmarket', p)].map(e => `${e.externalId}/${e.field}/${e.history ? 'h' : 'c'}`).sort();
  expect(scope('hobby')).toEqual(['p1/trend/h']);
  expect(scope('collector')).toEqual(['p1/trend-holo/c', 'p1/trend/c', 'p1/trend/h', 'p2/trend/c']);
  expect(scope('pro')).toEqual(['p1/trend-holo/h', 'p1/trend/h', 'p1/trend/h', 'p2/trend/h']); // die benötigte Reihe doppelt, das Staging fasst zusammen
});

test.each(['hobby', 'collector'] as const)('%s: no history, availability or outlier mark for a foreign variant; foreign changes keep the answer', async profile => {
  // A besitzt Reverse, B Normal; B hat an Tag 2 einen Ausreißer bei Normal (100 € → 1.000 €, avg30 und avg7 bei 100 €).
  const jump: Prices = { ...day(100, 6), p1: { trend: 1000, 'trend-holo': 6, avg30: 100, avg7: 100 } };
  const x = await instance(); await x.profile(profile);
  x.own('a', 'reverse', at(1, 0)); x.own('b', 'plain', at(1, 0));
  await x.sync(1, day(100, 5)); await x.sync(2, jump);
  expect(x.history('a', 'plain', 2)).toBeNull();
  expect(x.history('b', 'reverse', 2)).toBeNull();
  expect(x.history('b', 'plain', 2)?.series[0].suspects).toEqual([{ day: '2026-11-02', minor: 100000, counted: 10000, reference: 'avg7' }]);
  expect(x.history('a', 'reverse', 2)?.series).toEqual([{ source: 'cardmarket', sourceName: 'Cardmarket', currency: 'EUR', externalId: 'p1', field: 'trend-holo', rebuiltSince: null, periods: [{ from: '2026-11-01', to: null }],
    points: [{ day: '2026-11-01', minor: 500 }, { day: '2026-11-02', minor: 600 }], suspects: [], okDays: ['2026-11-01', '2026-11-02'] }]);
  // B fügt Reverse hinzu und löscht es wieder; As Antwort gleicht der einer Instanz ganz ohne B.
  x.own('b', 'reverse', at(2, 12)); await x.sync(3, day(120, 7));
  x.drop('b', 'reverse'); await x.sync(4, day(120, 7));
  const y = await instance(); await y.profile(profile); y.own('a', 'reverse', at(1, 0));
  for (const [n, prices] of [day(100, 5), day(100, 6), day(120, 7), day(120, 7)].entries()) await y.sync(n + 1, prices);
  expect(x.history('a', 'reverse', 4)).toEqual(y.history('a', 'reverse', 4));
  expect(x.history('a', 'plain', 4)).toBeNull();
});

test('history starts with the own possession: a foreign earlier possession is invisible', async () => {
  const run = async (foreignEarlier: boolean, addedAfter: number) => {
    const x = await instance(); if (foreignEarlier) x.own('b', 'plain', at(1, 0));
    for (const [n, normal] of [100, 110, 120, 120, 130].entries()) {
      await x.sync(n + 1, day(normal));
      if (n + 1 === addedAfter) x.own('a', 'plain', at(n + 1, 12));
    }
    return x.history('a', 'plain', 5);
  };
  const series = (from: string, points: [string, number][]) => ({ series: [{ source: 'cardmarket', sourceName: 'Cardmarket', currency: 'EUR', externalId: 'p1', field: 'trend', rebuiltSince: null, periods: [{ from, to: null }], points: points.map(([d, minor]) => ({ day: d, minor })), suspects: [],
    okDays: ['2026-11-03', '2026-11-04', '2026-11-05'].filter(d => d >= from) }] });
  // Besitz nach dem Abruf von Tag 2: Verlauf ab Tag 3. Nach Tag 3: ab Tag 4, mit dem Wert, der an Tag 4 galt.
  expect(await run(false, 2)).toEqual(series('2026-11-03', [['2026-11-03', 12000], ['2026-11-05', 13000]]));
  expect(await run(true, 2)).toEqual(await run(false, 2));
  expect(await run(false, 3)).toEqual(series('2026-11-04', [['2026-11-04', 12000], ['2026-11-05', 13000]]));
  expect(await run(true, 3)).toEqual(await run(false, 3));
});

test('itemHistories collects by (item, variant); visibility decides null per account', async () => {
  const x = await instance();
  const { a, b, item } = x;
  x.own('a', 'plain', at(1, 0));
  await x.sync(1, day(100));
  const out = itemHistories(a, [
    { itemId: item.id, variant: 'plain', kind: 'card' }, { itemId: item.id, variant: 'reverse', kind: 'card' },
    { itemId: item.id, variant: 'plain', kind: 'card' }, { itemId: 'other', variant: null, kind: 'sealed' },
  ], { now: new Date(at(2)), timezone: 'UTC' });
  expect(out.get(`${item.id}\tplain`)?.series[0].points).toEqual([{ day: '2026-11-01', minor: 10000 }]);
  expect(out.get(`${item.id}\treverse`)).toBeNull(); // fremde Variante bei Hobby unsichtbar
  expect(out.get('other')).toBeNull(); // nicht besessen
  // b ohne Besitz sieht auch die eigene von a nicht.
  const outB = itemHistories(b, [{ itemId: item.id, variant: 'plain', kind: 'card' }], { now: new Date(at(2)), timezone: 'UTC' });
  expect(outB.get(`${item.id}\tplain`)).toBeNull();
});

test('last possession removed and added again: history only from the new possession', async () => {
  const x = await instance(); x.own('a', 'plain', at(1, 0));
  await x.sync(1, day(100)); x.drop('a', 'plain');
  expect(x.history('a', 'plain', 1)).toBeNull();
  await x.sync(2, day(110)); x.own('a', 'plain', at(2, 12)); await x.sync(3, day(120));
  expect(x.history('a', 'plain', 3)?.series[0]).toMatchObject({ periods: [{ from: '2026-11-03', to: null }], points: [{ day: '2026-11-03', minor: 12000 }] });
});

test('pro shows history everywhere; moving up starts with initial points, without a price change', async () => {
  const x = await instance(); x.own('a', 'plain', at(1, 0));
  await x.sync(1, day(100)); await x.sync(2, day(100));
  expect(x.history('a', 'reverse', 2)).toBeNull();
  await x.profile('pro');
  expect(x.history('a', 'reverse', 2)).toEqual({ series: [{ source: 'cardmarket', sourceName: 'Cardmarket', currency: 'EUR', externalId: 'p1', field: 'trend-holo', rebuiltSince: null, periods: [], points: [], suspects: [], okDays: [] }] });
  await x.sync(3, day(100));
  expect(x.history('a', 'reverse', 3)?.series[0]).toMatchObject({ periods: [{ from: '2026-11-03', to: null }], points: [{ day: '2026-11-03', minor: 500 }] });
  expect(x.history('b', 'plain', 3, 'other')?.series[0].points).toEqual([{ day: '2026-11-03', minor: 700 }]);
  // Die Reihe von Normal läuft unverändert weiter: kein neuer Punkt ohne Änderung, nichts rückwirkend.
  expect(x.history('a', 'plain', 3)?.series[0].points).toEqual([{ day: '2026-11-01', minor: 10000 }]);
});

test('moving down keeps the data but neither continues nor shows it', async () => {
  const x = await instance(); x.own('a', 'plain', at(1, 0)); await x.profile('pro');
  await x.sync(1, day(100)); await x.sync(2, day(110, 6, 8));
  await x.profile('hobby'); await x.sync(3, day(120, 7, 9));
  expect(x.history('b', 'plain', 3, 'other')).toBeNull();
  const file = priceViews(openPriceFileRead(pricesDirFor(x.db), 'demo-game')!); cleanup(() => file.close());
  expect(file.prepare("SELECT external_id, field, from_day, to_day FROM v_coverage WHERE external_id = 'p2'").all()).toEqual([{ external_id: 'p2', field: 'trend', from_day: '2026-11-01', to_day: '2026-11-03' }]);
  expect(file.prepare("SELECT valid_from, value_minor FROM v_value WHERE external_id = 'p2' ORDER BY valid_from").all()).toEqual([{ valid_from: '2026-11-01', value_minor: 700 }, { valid_from: '2026-11-02', value_minor: 800 }]);
});

test('search and client price data of an account do not change with foreign possessions and carry no history', async () => {
  const x = await instance(); x.own('a', 'plain', at(1, 0));
  await x.sync(1, day(100));
  const look = async () => ({ catalog: await searchCatalogAndOwn(x.a, { gameId: 'demo-game', query: 'synthetic', kind: 'card' }), own: await searchOwnEntries(x.a, 'synthetic'),
    prices: [...(await catalogPrices(x.a, [x.item.id, 'other'], { now: new Date(at(1, 12)), timezone: 'UTC' })).entries()] });
  const before = await look();
  x.own('b', 'reverse', at(1, 1)); x.own('b', 'plain', at(1, 1), 'other'); await x.sync(2, day(100));
  const after = await look();
  expect(after).toEqual(before);
  expect(JSON.stringify(after)).not.toMatch(/suspect|periods|points|history/);
  expect(before.prices).toEqual([[x.item.id, [expect.objectContaining({ variant: 'plain', minor: 10000 })]]]);
});

// Nachbesserung H2 (Gegenlesen PR #48): der Besitzbeginn (`owned_since`) lässt sich nicht zurückdatieren.
const clock = (iso: string) => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(iso)); };
afterEach(() => vi.useRealTimers());

test('restoring an export with a forged createdAt of 2020 shows history only from the restore on', async () => {
  const x = await instance(); x.own('b', 'plain', at(1, 0));
  await x.sync(1, day(100)); await x.sync(2, day(110));
  // Konto c erzeugt einen Export mit Normal; die Datei wird auf 2020 zurückdatiert und in das leere Konto a eingespielt.
  x.own('c', 'plain', at(2, 7));
  const doc = await exportCollection(x.c);
  const forged = { ...doc, entries: doc.entries.map(e => ({ ...e, createdAt: '2020-01-01T00:00:00.000Z', updatedAt: '2020-01-01T00:00:00.000Z' })) };
  clock(at(2, 12)); await restoreCollection(x.a, JSON.stringify(forged)); vi.useRealTimers();
  expect(x.db.select({ createdAt: collectionEntry.createdAt, ownedSince: collectionEntry.ownedSince }).from(collectionEntry).where(eq(collectionEntry.userId, 'a')).all())
    .toEqual([{ createdAt: '2020-01-01T00:00:00.000Z', ownedSince: at(2, 12) }]);
  expect(x.history('a', 'plain', 2)?.series[0]).toMatchObject({ periods: [], points: [] });
  await x.sync(3, day(120));
  expect(x.history('a', 'plain', 3)?.series[0]).toMatchObject({ periods: [{ from: '2026-11-03', to: null }], points: [{ day: '2026-11-03', minor: 12000 }] });
});

test('changing the variant of an entry starts the possession of the new variant; merging keeps the earlier one', async () => {
  const x = await instance(); x.own('b', 'reverse', at(1, 0));
  clock(at(1, 0)); const added = await addEntry(x.a, { ...x.input, variant: 'plain' }); vi.useRealTimers();
  const id = 'entry' in added ? added.entry.id : '';
  await x.sync(1, day(100, 5)); await x.sync(2, day(110, 6));
  clock(at(2, 12)); await updateEntry(x.a, id, { variant: 'reverse' }); vi.useRealTimers();
  await x.sync(3, day(120, 7));
  expect(x.history('a', 'reverse', 3)?.series[0]).toMatchObject({ periods: [{ from: '2026-11-03', to: null }], points: [{ day: '2026-11-03', minor: 700 }] });
  // Nur Anzahl oder Zustand geändert: der Besitzbeginn bleibt.
  clock(at(3, 12)); await updateEntry(x.a, id, { quantity: 2 }); vi.useRealTimers();
  expect(x.db.select({ ownedSince: collectionEntry.ownedSince }).from(collectionEntry).where(eq(collectionEntry.id, id)).get()).toEqual({ ownedSince: at(2, 12) });
  // Zusammenführen mit einem gleichen Posten: der frühere Besitzbeginn bleibt.
  clock(at(3, 13)); await addEntry(x.a, { ...x.input, variant: 'reverse', quantity: 1 }, { merge: true }); vi.useRealTimers();
  expect(x.db.select({ ownedSince: collectionEntry.ownedSince, quantity: collectionEntry.quantity }).from(collectionEntry).where(eq(collectionEntry.id, id)).get()).toEqual({ ownedSince: at(2, 12), quantity: 3 });
});

test('an own product moved onto a catalog item starts a new possession', async () => {
  const x = await instance();
  x.db.insert(ownProduct).values({ id: 'u_own', userId: 'a', gameId: 'demo-game', kind: 'card', name: 'Synthetic own', languages: ['en'], variants: ['plain'], createdAt: at(1, 0) }).run();
  x.db.insert(collectionEntry).values({ id: 'own-entry', userId: 'a', ownProductId: 'u_own', quantity: 1, language: 'en', condition: 'NM', variant: 'plain', createdAt: at(1, 0), updatedAt: at(1, 0), ownedSince: at(1, 0) }).run();
  clock(at(2, 12)); runInTransaction(x.db, tx => repointEntries(tx, { ownProductId: 'u_own', ownerId: 'a' }, { itemId: x.item.id })); vi.useRealTimers();
  expect(x.db.select({ itemId: collectionEntry.itemId, ownedSince: collectionEntry.ownedSince }).from(collectionEntry).where(eq(collectionEntry.id, 'own-entry')).get()).toEqual({ itemId: x.item.id, ownedSince: at(2, 12) });
});

// Nachbesserung M1: bei Pro bleibt eine ausgemusterte Karte mit Posten im Umfang (nie gelöscht, solange ein Bestand sie braucht).
test('pro keeps the needed series of a retired item with entries, with history', async () => {
  const x = await instance(); x.own('a', 'plain', at(1, 0)); await x.profile('pro');
  await x.sync(1, day(100)); x.retire(); await x.sync(2, day(110));
  expect([...priceScope(x.db, 'demo-game', 'cardmarket', 'pro')].filter(e => e.externalId === 'p1' && e.field === 'trend')).toEqual(expect.arrayContaining([{ externalId: 'p1', field: 'trend', history: true }]));
  const value = await collectionValue(x.a, {}, { now: new Date(at(2, 12)), timezone: 'UTC' });
  expect(value.entries[0]).toMatchObject({ basis: 'market', minor: 11000 });
});

// Entscheid Oliver 25.10.2026 (Ausreißer ohne Gedächtnis), Preisfolgen aus beiden Codex-Berichten: mit und ohne früheren
// Fremdbesitz dieselbe Antwort für Summen, Tagesstände, Marken, Verlauf, okDays und „neu aufgebaut seit“.
const refs = (normal: number, ref: number): Prices => ({ ...day(normal), p1: { trend: normal, 'trend-holo': 5, avg30: ref, avg7: ref } });
async function world(profile: PriceProfile, foreignEarlier: boolean, plan: { addedAfter: number; days: Prices[] }) {
  const x = await instance(); await x.profile(profile);
  if (foreignEarlier) x.own('b', 'plain', at(1, 0));
  const answers: unknown[] = [];
  for (const [n, prices] of plan.days.entries()) {
    const d = n + 1;
    await x.sync(d, prices);
    if (d === plan.addedAfter) x.db.insert(collectionEntry).values({ id: 'a-plain', userId: 'a', itemId: x.item.id, quantity: 1, language: 'en', condition: 'NM', variant: 'plain',
      purchaseMinor: 700, createdAt: at(d, 12), updatedAt: at(d, 12), ownedSince: at(d, 12) }).run();
    if (d < plan.addedAfter) continue;
    const value = await collectionValue(x.a, {}, { now: new Date(at(d, 13)), timezone: 'UTC' });
    await snapshotAll(new Date(at(d, 22)), { db: x.db, timezone: 'UTC', maxAgeDays: 7 });
    const snapshot = x.db.select().from(collectionSnapshot).where(and(eq(collectionSnapshot.userId, 'a'), eq(collectionSnapshot.day, `2026-11-${String(d).padStart(2, '0')}`))).all()
      .map(({ recordedAt: _r, ...row }) => { void _r; return row; });
    answers.push({ d, entries: value.entries.map(e => ({ basis: e.basis, minor: e.minor, held: e.held, rawMinor: e.rawMinor })), total: value.total, snapshot,
      history: x.history('a', 'plain', d), catalog: [...(await catalogPrices(x.a, [x.item.id], { now: new Date(at(d, 13)), timezone: 'UTC' })).values()] });
  }
  return answers;
}
test.each(['hobby', 'collector'] as const)('%s: earlier foreign observation changes neither sums, day states, marks nor history', async profile => {
  // Codex 2: 7 € Kaufpreis-Ersatz gegen 100 € Marktwert vor dem ersten eigenen Abruf, danach Sprung auf 1.000 €.
  const sums = { addedAfter: 2, days: [refs(100, 100), refs(100, 100), refs(1000, 100), refs(1000, 100)] };
  const alone = await world(profile, false, sums);
  expect(await world(profile, true, sums)).toEqual(alone);
  expect((alone[0] as { entries: unknown[] }).entries).toEqual([{ basis: 'purchase', minor: 700, held: false, rawMinor: undefined }]);
  expect((alone[1] as { entries: unknown[] }).entries).toEqual([{ basis: 'market', minor: 10000, held: true, rawMinor: 100000 }]);
  // Codex 1: B beobachtet 100 → 1.000 → 1.000; A ab dem nächsten Tag: 100 bei Referenzen 100, dann 110 bei Referenzen 50.
  const marks = { addedAfter: 3, days: [refs(100, 100), refs(1000, 100), refs(1000, 100), refs(100, 100), refs(110, 50)] };
  const first = await world(profile, false, marks);
  expect(await world(profile, true, marks)).toEqual(first);
  const last = first.at(-1) as { history: { series: { suspects: unknown[] }[] } };
  expect(last.history.series[0].suspects).toEqual([{ day: '2026-11-05', minor: 11000, counted: 5000, reference: 'avg7' }]);
});

test('pro sees market values from before its own possession; hobby falls back to the purchase price until its first own fetch', async () => {
  const x = await instance(); x.own('b', 'plain', at(1, 0)); await x.sync(1, day(100));
  x.db.insert(collectionEntry).values({ id: 'a-plain', userId: 'a', itemId: x.item.id, quantity: 1, language: 'en', condition: 'NM', variant: 'plain', purchaseMinor: 700, createdAt: at(1, 12), updatedAt: at(1, 12), ownedSince: at(1, 12) }).run();
  const valueOn = async () => (await collectionValue(x.a, {}, { now: new Date(at(1, 13)), timezone: 'UTC' })).entries[0];
  expect(await valueOn()).toMatchObject({ basis: 'purchase', minor: 700 });
  expect([...(await catalogPrices(x.a, [x.item.id], { now: new Date(at(1, 13)), timezone: 'UTC' })).entries()]).toEqual([]);
  await x.profile('pro');
  expect(await valueOn()).toMatchObject({ basis: 'market', minor: 10000 });
});

// Nachbesserung 2, medium 4: im Altadapter (Spiel noch nicht umgezogen) zählt der erste ok-Abruf ab dem Besitzbeginn, nicht dessen Kalendertag.
test('legacy adapter: a fetch at 06:00 before the possession at 12:00 the same day stays hidden', async () => {
  const c = await collectionDb(tmp(), cleanup); const { db, item } = c;
  db.delete(catalogPriceKey).run();
  db.insert(catalogPriceKey).values({ itemId: item.id, variant: 'plain', source: 'cardmarket', externalId: 'p1', field: 'trend' }).run();
  db.insert(priceFetch).values({ source: 'cardmarket', gameId: 'demo-game', day: '2026-11-01', attemptedAt: at(1, 6), status: 'ok' }).run();
  db.insert(pricePoint).values({ source: 'cardmarket', externalId: 'p1', field: 'trend', currency: 'EUR', day: '2026-11-01', valueMinor: 100 }).run();
  db.insert(collectionEntry).values({ id: 'legacy-entry', userId: 'a', itemId: item.id, quantity: 1, language: 'en', condition: 'NM', variant: 'plain', createdAt: at(1, 12), updatedAt: at(1, 12), ownedSince: at(1, 12) }).run();
  const history = itemPriceHistory(c.a, item.id, 'plain', { now: new Date(at(1, 13)), timezone: 'UTC' });
  expect(history?.series[0]).toMatchObject({ periods: [], points: [], okDays: [] });
  db.insert(priceFetch).values({ source: 'cardmarket', gameId: 'demo-game', day: '2026-11-02', attemptedAt: at(2, 6), status: 'ok' }).run();
  expect(itemPriceHistory(c.a, item.id, 'plain', { now: new Date(at(2, 13)), timezone: 'UTC' })?.series[0]).toMatchObject({ periods: [{ from: '2026-11-02', to: null }], points: [{ day: '2026-11-02', minor: 100 }], okDays: ['2026-11-02'] });
});
