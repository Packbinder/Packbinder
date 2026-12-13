import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { card, moduleFixture, setRecord } from '../../../tests/helpers/catalog';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { applyBatch, createApplyRun } from '../catalog/apply';
import { addEntry } from '../collection/commands';
import { addOpeningContent, openEntry } from '../collection/opening';
import { listEntryRows } from '../collection/repo/list';
import { sellEntry, saleResult } from '../collection/sale';
import { addWish, wishlistView } from '../collection/wishlist';
import { openPriceFileWrite, pricesDirFor } from '../db/prices/file';
import { catalogItem, catalogPriceKey } from '../db/schema/catalog';
import { collectionEntry } from '../db/schema/collection';
import { collectionSnapshot } from '../db/schema/pricing';
import { deleteUserRows } from '../auth/account';
import { exportCollection } from '../exchange/export';
import { restoreCollection } from '../exchange/restore';
import { withReferences } from './references';
import { monthMovers } from './review';
import { snapshotAll, snapshotSeries } from './snapshot';
import { beginImport } from './store/import';
import { markGlobalMigrated } from './store/markers';
import { catalogPrices, collectionValue, marketUnitsAtSync } from './value';
import { getValueRules, saveValueRules, VALUE_RULE_CONDITION_DEFAULTS } from './value-rules';
import { setPriceProfileSync } from './visibility';
const tmp = useTmpDir(); const cleanup = useCleanup();
const DAY = '2026-10-31'; const now = new Date('2026-10-31T12:00:00Z');
beforeEach(() => { vi.useFakeTimers({ now, toFake: ['Date'] }); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
const EARLY = '2026-09-01T00:00:00.000Z';

// Spec Abschlag §3: Abschlag je Zustand und Sprache, je Konto, nur auf den Marktwert von Karten im Wertweg. Sollbeträge fest im Test.
async function setup() {
  const d = await collectionDb(tmp(), cleanup);
  setPriceProfileSync(d.db, 'pro'); markGlobalMigrated(d.db, new Date('2026-10-01T00:00:00Z'));
  applyBatch(d.db, createApplyRun(moduleFixture, { now: new Date('2026-09-01T12:00:00Z') }), [setRecord,
    ...[1, 2, 3].map(n => card({ number: `v${n}`, nameEn: `Value ${n}`, priceKeys: [{ variant: 'plain', source: 'cardmarket', externalId: `c${n}`, field: 'trend' }], sourceKeys: [{ source: 'demo-source', externalId: `card-v${n}` }] }))]);
  const item = (n: number) => d.db.select().from(catalogItem).where(eq(catalogItem.number, `v${n}`)).get()!.id;
  d.db.insert(catalogPriceKey).values({ itemId: 'sealed-item', variant: '', source: 'cardmarket', externalId: 'box', field: 'trend' }).run();
  const file = openPriceFileWrite(pricesDirFor(d.db), 'demo-game'); cleanup(() => file.close());
  const publish = (day: string, rows: Record<string, number>) => {
    const scope = Object.keys(rows).map(externalId => ({ externalId, field: 'trend', history: true }));
    const job = beginImport(file, { source: 'cardmarket', scope: withReferences(scope, new Map()) });
    for (const [externalId, trend] of Object.entries(rows)) job.add(externalId, { trend });
    job.commit({ day, now: new Date(`${day}T06:41:00Z`), dataCreatedAt: null });
  };
  publish('2026-10-01', { c1: 8, c2: 4, box: 30 });
  publish(DAY, { c1: 10, c2: 3.33, c3: 1.01, box: 40 });
  const own = async (ctx: typeof d.a, input: Parameters<typeof addEntry>[1]) => { const r = await addEntry(ctx, input); if (!('entry' in r)) throw new Error('dup'); d.db.update(collectionEntry).set({ ownedSince: EARLY }).where(eq(collectionEntry.id, r.entry.id)).run(); return r.entry; };
  const cardOf = (n: number, patch = {}) => ({ itemId: item(n), quantity: 1, language: 'en', variant: 'plain', condition: 'NM', ...patch });
  return { ...d, item, own, cardOf, publish, file };
}
const failure = async (run: Promise<unknown>) => run.then(() => null, (e: { body?: { code?: string } }) => e.body?.code);
const ON = { on: true, conditions: { EX: 85 }, languages: { de: 50 } };

test('off: all amounts stay exactly the same, with and without stored rules', async () => {
  const d = await setup();
  await d.own(d.a, d.cardOf(1, { condition: 'EX', language: 'de', quantity: 2, purchaseMinor: 300 }));
  await d.own(d.a, { itemId: 'sealed-item', quantity: 1, language: 'en', condition: 'sealed' });
  const before = await collectionValue(d.a, {}, { now });
  expect(before.total.market.cardmarket).toEqual({ minor: 6000, pieces: 3 });
  await saveValueRules(d.a, { ...ON, on: false });
  expect(await collectionValue(d.a, {}, { now })).toEqual(before);
  expect((await getValueRules(d.a)).on).toBe(false);
});

test('on: a card EX 85 % in a language at 50 % is multiplied and rounded per piece', async () => {
  const d = await setup();
  const both = await d.own(d.a, d.cardOf(1, { condition: 'EX', language: 'de', quantity: 2, purchaseMinor: 300 }));
  const only = await d.own(d.a, d.cardOf(2, { condition: 'EX' }));
  const half = await d.own(d.a, d.cardOf(3, { language: 'de' }));
  const plain = await d.own(d.a, d.cardOf(1));
  await saveValueRules(d.a, ON);
  const value = await collectionValue(d.a, {}, { now });
  const byId = new Map(value.entries.map(e => [e.id, e]));
  // 10,00 × 0,85 × 0,5 = 4,25 je Stück, zwei Stück.
  expect(byId.get(both.id)).toMatchObject({ basis: 'market', minor: 850, quantity: 2, discount: { marketMinor: 1000, percent: 42.5 } });
  // 3,33 × 0,85 = 2,8305 → 2,83.
  expect(byId.get(only.id)).toMatchObject({ minor: 283, discount: { marketMinor: 333, percent: 85 } });
  // 1,01 × 0,5 = 0,505 → kaufmännisch 0,51.
  expect(byId.get(half.id)).toMatchObject({ minor: 51, discount: { marketMinor: 101, percent: 50 } });
  // NM ist 100 %, die Sprache hat keine Zeile: kein Abschlag.
  expect(byId.get(plain.id)).toMatchObject({ minor: 1000 });
  expect(byId.get(plain.id)!.discount).toBeUndefined();
  expect(value.total.market.cardmarket).toEqual({ minor: 850 + 283 + 51 + 1000, pieces: 5 });
  // Einstand bleibt, die Differenz rechnet mit dem Wert nach Abschlag.
  expect(value.total.cost.minor).toBe(600);
  expect(value.total.difference).toEqual({ minor: 850 - 600, comparablePieces: 2 });
  expect(value.valueRulesOn).toBe(true);
});

test('list rows show the value after the discount and sort by it', async () => {
  const d = await setup();
  const worn = await d.own(d.a, d.cardOf(1, { condition: 'PO' }));
  const good = await d.own(d.a, d.cardOf(2));
  await saveValueRules(d.a, { on: true, conditions: { PO: 25 }, languages: {} });
  const list = await listEntryRows(d.a, { kind: 'card', sort: 'value' }, { now });
  // 10,00 × 25 % = 2,50 liegt hinter 3,33 ohne Abschlag.
  expect(list.rows.map(r => [r.id, r.valueMinor])).toEqual([[good.id, 333], [worn.id, 250]]);
  expect(list.rows[1].values[0].discount).toEqual({ marketMinor: 1000, percent: 25 });
});

test('sealed, purchase fallback, cost, catalog, wishlist, sales and history stay unchanged', async () => {
  const d = await setup();
  // Sealed in einer Sprache mit Regel: auch dann kein Abschlag.
  await d.own(d.a, { itemId: 'sealed-item', quantity: 1, language: 'de', condition: 'damaged' });
  const fallback = await d.own(d.a, { ...d.input, condition: 'EX', purchaseMinor: 500 });
  const sold = await d.own(d.a, d.cardOf(1, { condition: 'EX', purchaseMinor: 100 }));
  await addWish(d.a, { itemId: d.item(1), variant: 'plain' });
  await sellEntry(d.a, sold.id, 1, { date: DAY, priceMinor: 900, currency: 'EUR' });
  const before = { catalog: await catalogPrices(d.a, [d.item(1)], { now }), wish: await wishlistView(d.a, { locale: 'de' }, { now }), units: marketUnitsAtSync(d.a, DAY, 'EUR', [{ itemId: d.item(1), variant: 'plain', language: 'de' }]) };
  await saveValueRules(d.a, { on: true, conditions: { EX: 50, GD: 50 }, languages: { de: 50 } });
  const value = await collectionValue(d.a, {}, { now });
  expect(value.byKind.sealed!.market.cardmarket).toEqual({ minor: 4000, pieces: 1 });
  expect(value.entries.find(e => e.id === fallback.id)).toMatchObject({ basis: 'purchase', minor: 500 });
  expect(value.total.cost.minor).toBe(500);
  expect(await catalogPrices(d.a, [d.item(1)], { now })).toEqual(before.catalog);
  expect(await wishlistView(d.a, { locale: 'de' }, { now })).toEqual(before.wish);
  expect(marketUnitsAtSync(d.a, DAY, 'EUR', [{ itemId: d.item(1), variant: 'plain', language: 'de' }])).toEqual(before.units);
  const row = d.db.select().from(collectionEntry).where(eq(collectionEntry.id, sold.id)).get()!;
  expect(saleResult(row)).toMatchObject({ revenueMinor: 900, costMinor: 100, profitMinor: 800 });
});

test('two accounts are separate; a language without a row counts 100 %', async () => {
  const d = await setup();
  await d.own(d.a, d.cardOf(1, { condition: 'EX' }));
  await d.own(d.b, d.cardOf(1, { condition: 'EX' }));
  await saveValueRules(d.a, ON);
  expect((await collectionValue(d.a, {}, { now })).total.market.cardmarket.minor).toBe(850);
  expect((await collectionValue(d.b, {}, { now })).total.market.cardmarket.minor).toBe(1000);
  expect((await getValueRules(d.b)).on).toBe(false);
});

test('stored opening costs stay the same, also after a new distribution', async () => {
  const d = await setup();
  const display = await d.own(d.a, { itemId: 'sealed-item', quantity: 1, language: 'en', condition: 'sealed', purchaseMinor: 1000 });
  const opening = await openEntry(d.a, display.id, { quantity: 1, date: DAY }, [d.cardOf(1, { condition: 'PO' }), d.cardOf(2, { condition: 'NM' })]);
  const costs = () => d.db.select({ id: collectionEntry.id, purchaseMinor: collectionEntry.purchaseMinor, quantity: collectionEntry.quantity }).from(collectionEntry).where(eq(collectionEntry.openedFromEntryId, opening.id)).all();
  const before = costs();
  // Marktwerte 10,00 und 3,33: ohne Abschlag bekommt die erste Karte den größeren Anteil.
  expect(before.map(r => r.purchaseMinor)).toEqual([750, 250]);
  await saveValueRules(d.a, { on: true, conditions: { PO: 25 }, languages: {} });
  expect(costs()).toEqual(before);
  // Neu verteilen über eine weitere Zeile: Das Gewicht bleibt der Rohwert, die Karte mit Abschlag behält ihren Vorrang.
  await addOpeningContent(d.a, opening.id, [d.cardOf(3)]);
  expect(costs().map(r => r.purchaseMinor).slice(0, 2)).toEqual([697, 232]);
});

test('the daily value uses the factor from the switch on; old days stay as they are', async () => {
  const d = await setup();
  await d.own(d.a, d.cardOf(1, { condition: 'EX' }));
  await snapshotAll(new Date('2026-10-31T20:00:00Z'), { db: d.db, timezone: 'UTC' });
  await saveValueRules(d.a, ON);
  vi.setSystemTime(new Date('2026-11-01T12:00:00Z'));
  d.publish('2026-11-01', { c1: 10 });
  await snapshotAll(new Date('2026-11-01T20:00:00Z'), { db: d.db, timezone: 'UTC' });
  const stored = d.db.select().from(collectionSnapshot).where(eq(collectionSnapshot.userId, 'a')).all().sort((x, y) => x.day.localeCompare(y.day));
  expect(stored.map(s => [s.day, (s.sources as Record<string, { market_minor: number }>).cardmarket.market_minor])).toEqual([[DAY, 1000], ['2026-11-01', 850]]);
  expect((await snapshotSeries(d.a, { from: DAY, to: '2026-11-01' })).map(day => day.valueMinor)).toEqual([1000, 850]);
});

test('top and flop use fixed amounts after the discount', async () => {
  const d = await setup();
  const up = await d.own(d.a, d.cardOf(1, { condition: 'EX', quantity: 2 }));
  const down = await d.own(d.a, d.cardOf(2, { language: 'de' }));
  // Sealed in einer Sprache mit Regel: 40,00 − 30,00 ohne Abschlag.
  const box = await d.own(d.a, { itemId: 'sealed-item', quantity: 1, language: 'de', condition: 'sealed' });
  await saveValueRules(d.a, ON);
  const { byCurrency } = await monthMovers(d.a, '2026-10', { today: '2026-11-02', timezone: 'UTC' });
  // (10,00 − 8,00) × 0,85 × 2 Stück = 3,40; (3,33 × 0,5 = 1,67) − (4,00 × 0,5 = 2,00) = −0,33.
  expect(byCurrency.EUR.top).toMatchObject([{ entryId: box.id, fromMinor: 3000, toMinor: 4000, changeMinor: 1000 }, { entryId: up.id, fromMinor: 680, toMinor: 850, changeMinor: 340 }]);
  expect(byCurrency.EUR.flop).toMatchObject([{ entryId: down.id, fromMinor: 200, toMinor: 167, changeMinor: -33 }]);
});

test('settings: defaults on first view, whole percent 0 to 100, only languages in the collection, last save wins', async () => {
  const d = await setup();
  await d.own(d.a, d.cardOf(1, { language: 'de' }));
  // Sealed zählt nicht: Für Englisch gibt es hier keine Karte.
  await d.own(d.a, { itemId: 'sealed-item', quantity: 1, language: 'en', condition: 'sealed' });
  const first = await getValueRules(d.a);
  expect(first).toEqual({ on: false, conditions: VALUE_RULE_CONDITION_DEFAULTS, languages: [{ key: 'de', percent: 100 }] });
  expect(VALUE_RULE_CONDITION_DEFAULTS).toEqual([{ key: 'MT', percent: 100 }, { key: 'NM', percent: 100 }, { key: 'EX', percent: 85 }, { key: 'GD', percent: 70 }, { key: 'LP', percent: 55 }, { key: 'PL', percent: 40 }, { key: 'PO', percent: 25 }]);
  await saveValueRules(d.a, { on: true, conditions: { EX: 80 }, languages: { de: 60 } });
  const saved = await getValueRules(d.a);
  expect(saved.on).toBe(true);
  expect(saved.conditions.find(c => c.key === 'EX')!.percent).toBe(80);
  expect(saved.conditions.find(c => c.key === 'GD')!.percent).toBe(70);
  expect(saved.languages).toEqual([{ key: 'de', percent: 60 }]);
  for (const bad of [{ EX: 101 }, { EX: -1 }, { EX: 1.5 }, { EX: Number.NaN }]) expect(await failure(saveValueRules(d.a, { on: true, conditions: bad, languages: {} }))).toBe('INVALID_PERCENT');
  expect(await failure(saveValueRules(d.a, { on: true, conditions: { XX: 50 }, languages: {} }))).toBe('INVALID_PERCENT');
  expect(await failure(saveValueRules(d.a, { on: true, conditions: {}, languages: { '': 50 } }))).toBe('INVALID_PERCENT');
  expect(await failure(saveValueRules(d.a, { on: true, conditions: {}, languages: { nirgends: 50 } }))).toBe('INVALID_PERCENT');
  expect((await getValueRules(d.a)).conditions.find(c => c.key === 'EX')!.percent).toBe(80);
});

test('export and restore keep switch and rules; an older export has none; a manipulated file restores nothing', async () => {
  const d = await setup();
  await d.own(d.a, d.cardOf(1, { condition: 'EX' }));
  await saveValueRules(d.a, ON);
  const file = await exportCollection(d.a);
  expect(file.valueRules).toMatchObject({ on: true, rules: expect.arrayContaining([{ kind: 'condition', key: 'EX', percent: 85 }, { kind: 'language', key: 'de', percent: 50 }]) });
  for (const bad of [{ on: true, rules: [{ kind: 'condition', key: 'EX', percent: 101 }] }, { on: true, rules: [{ kind: 'other', key: 'EX', percent: 50 }] }, { on: true, rules: [{ kind: 'condition', key: 'XX', percent: 50 }] }])
    await expect(restoreCollection(d.b, JSON.stringify({ ...file, valueRules: bad }))).rejects.toThrow();
  await restoreCollection(d.b, JSON.stringify(file));
  expect(await getValueRules(d.b)).toMatchObject({ on: true });
  expect((await collectionValue(d.b, {}, { now })).total.market.cardmarket.minor).toBe(850);
  const { valueRules: _rules, ...older } = file; void _rules;
  await restoreCollection(d.c, JSON.stringify(older));
  expect((await getValueRules(d.c)).on).toBe(false);
});

test('rules do not block a restore and go with the account', async () => {
  const d = await setup();
  await d.own(d.a, d.cardOf(1));
  const file = await exportCollection(d.a);
  await saveValueRules(d.b, ON);
  await restoreCollection(d.b, JSON.stringify(file));
  expect((await getValueRules(d.b)).on).toBe(false);
  deleteUserRows(d.db, 'b');
  expect(d.db.$client.prepare("SELECT count(*) AS n FROM account_value_rule WHERE user_id = 'b'").get()).toEqual({ n: 0 });
});

// Gegenlesen #81: Sprachen stehen in den Manifesten, auch in gemischter Schreibung. Ein Konto mit einer solchen Karte muss die Bewertung speichern können.
test('a language of a manifest with capitals saves, counts and survives export and restore; an unknown one does not restore', async () => {
  const d = await setup();
  const card = await d.own(d.a, d.cardOf(1));
  d.db.update(collectionEntry).set({ language: 'zh-Hans' }).where(eq(collectionEntry.id, card.id)).run();
  await saveValueRules(d.a, { on: true, conditions: {}, languages: { 'zh-Hans': 50 } });
  expect((await getValueRules(d.a)).languages).toEqual([{ key: 'zh-Hans', percent: 50 }]);
  expect((await collectionValue(d.a, {}, { now })).total.market.cardmarket.minor).toBe(500);
  const file = await exportCollection(d.a);
  expect(file.valueRules!.rules).toContainEqual({ kind: 'language', key: 'zh-Hans', percent: 50 });
  await expect(restoreCollection(d.b, JSON.stringify({ ...file, entries: [], valueRules: { on: true, rules: [{ kind: 'language', key: 'nirgends', percent: 50 }] } }))).rejects.toThrow('INVALID_EXPORT');
  await restoreCollection(d.b, JSON.stringify({ ...file, entries: [] }));
  expect((await getValueRules(d.b)).on).toBe(true);
});

// Gegenlesen #81: Das Formular schickt jede Sprache des Bestands; auch eine, die nur das Objekt kennt, darf das Speichern nicht verhindern.
test('a language only found in the collection can be saved', async () => {
  const d = await setup();
  const card = await d.own(d.a, d.cardOf(1));
  d.db.update(collectionEntry).set({ language: 'objektsprache' }).where(eq(collectionEntry.id, card.id)).run();
  await saveValueRules(d.a, { on: true, conditions: {}, languages: { objektsprache: 50 } });
  expect((await getValueRules(d.a)).languages).toEqual([{ key: 'objektsprache', percent: 50 }]);
});

// Spec Grading §2: Der Marktwert bleibt der der Rohkarte. Auf gegradete Posten wirkt kein Abschlag je Zustand, der je Sprache gilt weiter.
const PSA10 = { gradeCompany: 'PSA', gradeLabel: '10' };
test('graded: off the amounts equal the raw card, on only the language factor counts', async () => {
  const d = await setup();
  const raw = await d.own(d.a, d.cardOf(1, { condition: 'EX', language: 'de', quantity: 2, purchaseMinor: 300 }));
  const gradedDe = await d.own(d.a, d.cardOf(1, { condition: 'EX', language: 'de', quantity: 2, purchaseMinor: 300, ...PSA10 }));
  const gradedEn = await d.own(d.a, d.cardOf(1, { condition: 'EX', quantity: 1, ...PSA10 }));
  const line = async (id: string) => (await collectionValue(d.a, {}, { now })).entries.find(e => e.id === id)!;
  // Aus: Rohkarte und PSA 10 sind gleich viel wert, 10,00 je Stück.
  expect((await line(raw.id)).minor).toBe(2000);
  expect((await line(gradedDe.id)).minor).toBe(2000);
  expect((await line(gradedEn.id)).minor).toBe(1000);
  await saveValueRules(d.a, ON);
  // An: Rohkarte 10,00 × 0,85 × 0,5 = 4,25; gegradet nur die Sprache 10,00 × 0,5 = 5,00; Englisch ohne Abschlag und ohne Hinweis.
  expect(await line(raw.id)).toMatchObject({ minor: 850, discount: { marketMinor: 1000, percent: 42.5 } });
  expect(await line(gradedDe.id)).toMatchObject({ minor: 1000, discount: { marketMinor: 1000, percent: 50 } });
  const en = await line(gradedEn.id);
  expect(en.minor).toBe(1000); expect(en.discount).toBeUndefined();
  const total = await collectionValue(d.a, {}, { now });
  expect(total.total.market.cardmarket).toEqual({ minor: 2850, pieces: 5 });
  // Die Differenz rechnet gegen denselben Einstand, gegradet oder nicht.
  expect(total.total.cost.minor).toBe(1200);
});

test('graded: the daily value and top and flop skip the condition factor, with fixed amounts', async () => {
  const d = await setup();
  const raw = await d.own(d.a, d.cardOf(1, { condition: 'EX', quantity: 2 }));
  const graded = await d.own(d.a, d.cardOf(1, { condition: 'EX', quantity: 2, ...PSA10 }));
  const gradedDe = await d.own(d.a, d.cardOf(2, { condition: 'PO', language: 'de', ...PSA10 }));
  await saveValueRules(d.a, ON);
  await snapshotAll(new Date('2026-10-31T20:00:00Z'), { db: d.db, timezone: 'UTC' });
  // Roh 10,00 × 0,85 × 2 = 17,00; gegradet 10,00 × 2 = 20,00; gegradet Deutsch 3,33 × 0,5 = 1,67 (Zustand PO zählt nicht).
  expect((await snapshotSeries(d.a, { from: DAY, to: DAY })).map(day => day.valueMinor)).toEqual([3867]);
  const { byCurrency } = await monthMovers(d.a, '2026-10', { today: '2026-11-02', timezone: 'UTC' });
  // (10,00 − 8,00) × 2 = 4,00 gegradet; (10,00 − 8,00) × 0,85 × 2 = 3,40 roh; (3,33 − 4,00) × 0,5 auf ganze Cent je Stichtag: 1,67 − 2,00 = −0,33.
  expect(byCurrency.EUR.top).toMatchObject([{ entryId: graded.id, fromMinor: 800, toMinor: 1000, changeMinor: 400 }, { entryId: raw.id, fromMinor: 680, toMinor: 850, changeMinor: 340 }]);
  expect(byCurrency.EUR.flop).toMatchObject([{ entryId: gradedDe.id, fromMinor: 200, toMinor: 167, changeMinor: -33 }]);
});
