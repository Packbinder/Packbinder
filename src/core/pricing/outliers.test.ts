import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { cardmarket } from '../../../modules/sources/cardmarket';
import { addEntry } from '../collection/commands';
import { catalogPriceKey } from '../db/schema/catalog';
import { collectionEntry } from '../db/schema/collection';
import { priceOutlierThreshold, setPriceOutlierThreshold } from '../settings';
import { marketPrice, syncPrices } from './import';
import { decideOutlier, type OutlierInput } from './outliers';
import { withPriceRead } from './store/read';
import { catalogPrices, collectionValue } from './value';

// Spec Preise §5 (Entscheid Oliver 25.10.2026, ohne Gedächtnis): reine Entscheidung je (Reihe, Tag) aus Rohwert und
// Referenzen desselben Tages. Die Folgen über mehrere Tage prüft store/outliers.test.ts.
const at = (patch: Partial<OutlierInput>): OutlierInput => ({ value: 100, avg7: 100, avg30: 100, threshold: 0.5, ...patch });
const keep = { held: false, counted: null, reference: null };

test('held when the raw value deviates from avg7 (else avg30) by more than T, from 10 cents; counted is that average', () => {
  expect(decideOutlier(at({ value: 150 }))).toEqual(keep); // |v − r| = 0,5 · r ist nicht mehr als T · r
  expect(decideOutlier(at({ value: 151 }))).toEqual({ held: true, counted: 100, reference: 'avg7' });
  expect(decideOutlier(at({ value: 49 }))).toEqual({ held: true, counted: 100, reference: 'avg7' });
  expect(decideOutlier(at({ value: 151, avg7: null }))).toEqual({ held: true, counted: 100, reference: 'avg30' });
  expect(decideOutlier(at({ value: 9, avg7: 1 }))).toEqual(keep); // unter 10 Cent nie gehalten
  expect(decideOutlier(at({ value: 121, threshold: 0.2 }))).toEqual({ held: true, counted: 100, reference: 'avg7' });
  expect(decideOutlier(at({ value: 599, threshold: 5 }))).toEqual(keep);
});

test('a jump that avg7 already follows is not held; a tenfold jump with barely risen avg7 is', () => {
  expect(decideOutlier(at({ value: 1000, avg7: 900, avg30: 100 }))).toEqual(keep);
  expect(decideOutlier(at({ value: 1000, avg7: 110, avg30: 100 }))).toEqual({ held: true, counted: 110, reference: 'avg7' });
});

test('without both references the value is unchecked; NULL is no price', () => {
  expect(decideOutlier(at({ value: 1000, avg7: null, avg30: null }))).toEqual(keep);
  expect(decideOutlier(at({ value: null }))).toEqual(keep);
});

// Durchstich: Import über syncPrices mit Referenzen aus dem Manifest und Schwelle aus der Instanz, Summe über den
// zugelassenen Wert, Einzelwert und Verlauf über den Rohwert.
const tmp = useTmpDir(); const cleanup = useCleanup(); afterEach(() => vi.unstubAllEnvs());
async function synced() {
  const c = await collectionDb(tmp(), cleanup);
  await addEntry(c.a, { ...c.input, purchaseMinor: 250 });
  c.db.update(collectionEntry).set({ ownedSince: '2026-10-01T00:00:00.000Z' }).run(); // Besitz vor den Abrufen
  c.db.delete(catalogPriceKey).run();
  c.db.insert(catalogPriceKey).values({ itemId: c.item.id, variant: 'plain', source: 'cardmarket', externalId: 'x', field: 'trend' }).run();
  let guide: Record<string, number | null> = {};
  const source = { ...cardmarket, async *priceGuide() { yield { externalId: 'x', fields: guide }; }, priceGuideCreatedAt: () => '2026-10-24T02:00:00+0200' };
  const sync = async (day: string, fields: Record<string, number | null>) => { guide = fields; return syncPrices({ db: c.db, gameId: 'demo-game', now: new Date(`${day}T06:00Z`), sources: [source], signal: new AbortController().signal }); };
  const key = { gameId: 'demo-game', source: 'cardmarket', externalId: 'x', field: 'trend' };
  return { ...c, sync, key };
}

test('a held jump counts the average of the day; the single value and the history show the raw value', async () => {
  const { db, a, sync, key } = await synced();
  await sync('2026-10-24', { trend: 10, avg30: 1, avg7: 1.2 });
  expect(marketPrice(db, { ...key, day: '2026-10-24' })).toMatchObject({ minor: 120, held: true });
  const value = await collectionValue(a, {}, { now: new Date('2026-10-24T12:00Z'), timezone: 'UTC' });
  expect(value.entries[0]).toMatchObject({ basis: 'market', minor: 120, held: true, rawMinor: 1000 });
  const [own] = (await catalogPrices(a, [db.select().from(catalogPriceKey).get()!.itemId], { now: new Date('2026-10-24T12:00Z') })).values();
  expect(own).toEqual([expect.objectContaining({ variant: 'plain', minor: 1000 })]);
  const history = withPriceRead(db, { day: '2026-10-24', maxAgeDays: 7 }, read => read.history(key));
  expect(history.suspects).toEqual([{ day: '2026-10-24', minor: 1000, counted: 120, reference: 'avg7' }]);
  // Am Folgetag folgt avg7: der Rohwert zählt, der Vortag bleibt beim Durchschnitt.
  await sync('2026-10-25', { trend: 10, avg30: 1, avg7: 9 });
  expect((await collectionValue(a, {}, { now: new Date('2026-10-25T12:00Z'), timezone: 'UTC' })).entries[0]).toMatchObject({ basis: 'market', minor: 1000, held: false });
  expect(marketPrice(db, { ...key, day: '2026-10-24' })).toMatchObject({ minor: 120, held: true });
});

test('the threshold is an instance setting from 0.2 to 5.0, admin only, and applies from the next import', async () => {
  const { db, a, b, sync, key } = await synced();
  expect(priceOutlierThreshold(db)).toBe(0.5);
  for (const bad of [0.19, 5.01, Number.NaN]) await expect(setPriceOutlierThreshold(a, bad)).rejects.toThrow('INVALID_THRESHOLD');
  await expect(setPriceOutlierThreshold(b, 1)).rejects.toThrow();
  await sync('2026-10-24', { trend: 1, avg30: 1 });
  await setPriceOutlierThreshold(a, 5);
  expect(priceOutlierThreshold(db)).toBe(5);
  await sync('2026-10-25', { trend: 5, avg30: 1 });
  expect(marketPrice(db, { ...key, day: '2026-10-25' }).minor).toBe(500);
  await setPriceOutlierThreshold(a, 0.2);
  expect(marketPrice(db, { ...key, day: '2026-10-25' }).minor).toBe(500);
  await sync('2026-10-26', { trend: 1.3, avg30: 1 });
  expect(marketPrice(db, { ...key, day: '2026-10-26' })).toMatchObject({ minor: 100, held: true });
});

