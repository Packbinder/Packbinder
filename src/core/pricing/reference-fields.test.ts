import { readFileSync } from 'node:fs';
import { and, eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { collectionDb } from '../../../tests/helpers/collection';
import { priceViews } from '../../../tests/helpers/price-file';
import { cardmarket } from '../../../modules/sources/cardmarket';
import { syntheticGuide } from '../../../modules/sources/cardmarket/price-guide';
import { gameManifestSchema, type GameManifest } from '../modules/game-manifest';
import { gameModules } from '../modules/games';
import { catalogGame, catalogItem, catalogPriceKey } from '../db/schema/catalog';
import { collectionEntry } from '../db/schema/collection';
import { openPriceFileRead, pricesDirFor } from '../db/prices/file';
import type { Db } from '../db/client';
import { syncPrices } from './import';
import { referenceFields } from './references';
import { withPriceRead } from './store/read';

// Plan Preise T2.0: Referenzfelder (`avg7`, `avg30`, Foil) aus dem Cardmarket-Guide über Manifest, Import und Preisdatei bis
// zum Lesen für (Objekt, Variante, Tag). Alle Zahlen sind synthetisch (Recorder-Fixture `references.json`).
const tmp = useTmpDir(); const cleanup = useCleanup(); afterEach(() => vi.unstubAllEnvs());
type GuideRow = { idProduct: number } & Record<string, number | null>;
const fixture = JSON.parse(readFileSync('modules/sources/cardmarket/fixtures/prices/references.json', 'utf8')) as { createdAt: string; priceGuides: GuideRow[] };
const manifestOf = (id: string) => gameModules().find(g => g.manifest.id === id)!.manifest;

test('Cardmarket parser and capabilities deliver avg7 and the foil averages next to the value fields', async () => {
  for (const field of ['trend', 'trend-holo', 'trend-foil', 'avg7', 'avg7-foil', 'avg30', 'avg30-foil']) expect(cardmarket.capabilities.prices.fields[field]).toEqual({ currency: 'EUR' });
  const ctx = { metadata: {}, signal: new AbortController().signal, async *readJsonArray() { yield* fixture.priceGuides; yield { idProduct: 7 }; }, readText: async () => '', readJson: async () => null };
  const rows = []; for await (const row of cardmarket.priceGuide!(ctx, { idGame: 1 })) rows.push(row);
  expect(rows[1]).toEqual({ externalId: '100002', fields: { trend: 1.23, 'trend-holo': null, 'trend-foil': 2.34, avg7: 3.45, 'avg7-foil': 4.56, avg30: 5.67, 'avg30-foil': 6.78 } });
  // Fehlende Felder werden null; 0 bleibt 0 und wird erst beim Import zu „kein Wert“.
  expect(rows[2].fields).toMatchObject({ avg7: null, 'avg7-foil': 0, avg30: null, 'avg30-foil': 0 });
  expect(rows[4]).toEqual({ externalId: '7', fields: { trend: null, 'trend-holo': null, 'trend-foil': null, avg7: null, 'avg7-foil': null, avg30: null, 'avg30-foil': null } });
});

test('recorder replaces every reference price, keeps identifiers, null and 0', () => {
  const real = { version: 1, createdAt: '2026-10-24T00:00:00Z', priceGuides: [{ idProduct: 9, idCategory: 1, trend: 98.76, avg7: 54.32, 'avg7-foil': 0, avg30: 12.34, 'avg30-foil': null, 'trend-foil': 77.7 }] };
  expect(syntheticGuide(real).priceGuides[0]).toEqual({ idProduct: 9, idCategory: 1, trend: 1.23, avg7: 2.34, 'avg7-foil': 0, avg30: 3.45, 'avg30-foil': null, 'trend-foil': 4.56 });
});

test('manifests name base and confirmation per Cardmarket value field, never from another variant', () => {
  const ref = (field: string, base: string, confirm: string) => ({ source: 'cardmarket', field, base, confirm });
  expect(manifestOf('magic').priceReferences).toEqual([ref('trend', 'avg30', 'avg7'), ref('trend-foil', 'avg30-foil', 'avg7-foil')]);
  expect(manifestOf('cyberpunk').priceReferences).toEqual([ref('trend', 'avg30', 'avg7'), ref('trend-foil', 'avg30-foil', 'avg7-foil')]);
  expect(manifestOf('lorcana').priceReferences).toEqual([ref('trend', 'avg30', 'avg7'), ref('trend-foil', 'avg30-foil', 'avg7-foil')]);
  // Für `trend-holo` liefert der Guide keine eigenen Durchschnitte; Reverse bleibt „nicht geprüft“ statt Normal-Werte zu leihen.
  expect(manifestOf('pokemon').priceReferences).toEqual([ref('trend', 'avg30', 'avg7')]);
  expect(manifestOf('riftbound').priceReferences).toEqual([ref('trend', 'avg30', 'avg7'), ref('trend-foil', 'avg30-foil', 'avg7-foil')]);
  for (const id of ['one-piece', 'yugioh', 'digimon', 'vanguard']) expect(manifestOf(id).priceReferences).toEqual([ref('trend', 'avg30', 'avg7')]);
  expect(referenceFields(manifestOf('magic'), 'cardmarket', 'trend-foil')).toEqual({ base: 'avg30-foil', confirm: 'avg7-foil' });
  expect(referenceFields(manifestOf('pokemon'), 'cardmarket', 'trend-holo')).toBeNull();
});

test('manifest contract rejects references that could count as a value or point nowhere', () => {
  const base: Partial<GameManifest> = { ...manifestOf('lorcana') }; delete base.priceReferences;
  const parse = (priceReferences: unknown[]) => gameManifestSchema.safeParse({ ...base, priceReferences }).success;
  expect(parse([{ source: 'cardmarket', field: 'trend', base: 'avg30' }])).toBe(true);
  expect(parse([{ source: 'cardmarket', field: 'avg7', base: 'avg30' }])).toBe(false); // kein Wertfeld des Spiels
  expect(parse([{ source: 'cardmarket', field: 'trend', base: 'trend-foil' }])).toBe(false); // Referenz ist selbst ein Wertfeld
  expect(parse([{ source: 'cardmarket', field: 'trend', base: 'avg90' }])).toBe(false); // Feld liefert die Quelle nicht
  expect(parse([{ source: 'cardmarket', field: 'trend', base: 'avg30', confirm: 'avg30' }])).toBe(false);
  expect(parse([{ source: 'cardmarket', field: 'trend', base: 'avg30' }, { source: 'cardmarket', field: 'trend', base: 'avg30', confirm: 'avg7' }])).toBe(false);
  expect(parse([{ source: 'mtgjson', field: 'trend', base: 'avg30' }])).toBe(false);
});

// Ein Konto besitzt vier Karten (Demo, Variante plain → `trend`) und eine Magic-Foil-Karte (`trend-foil`).
async function setup() {
  const c = await collectionDb(tmp(), cleanup); const { db, item } = c;
  const products = fixture.priceGuides.map(row => String(row.idProduct));
  const cards = [...products.map((p, i) => ({ id: `card-${p}`, gameId: 'demo-game', variant: 'plain', field: 'trend', p, i })), { id: 'magic-foil', gameId: 'magic', variant: 'foil', field: 'trend-foil', p: '100002', i: 9 }];
  db.insert(catalogGame).values({ id: 'magic', kind: 'full', enabled: true, updatedAt: 'now' }).run();
  db.insert(catalogItem).values(cards.map(card => ({ ...item, id: card.id, gameId: card.gameId, number: `r${card.i}`, numberKey: `r${card.i}`, slug: `ref-${card.id}`, nameEn: `Synthetic ${card.id}`, nameSearch: `synthetic ${card.id}` }))).run();
  db.insert(catalogPriceKey).values(cards.map(card => ({ itemId: card.id, variant: card.variant, source: 'cardmarket', externalId: card.p, field: card.field }))).run();
  db.insert(collectionEntry).values(cards.map(card => ({ id: `entry-${card.id}`, userId: 'a', itemId: card.id, quantity: 1, language: 'en', condition: 'NM', variant: card.variant, createdAt: 'now', updatedAt: 'now' }))).run();
  const source = { ...cardmarket, async *priceGuide() { for (const row of fixture.priceGuides) { const fields: Record<string, number | null> = { ...row }; delete fields.idProduct; delete fields.idCategory; yield { externalId: String(row.idProduct), fields }; } }, priceGuideCreatedAt: () => fixture.createdAt };
  const sync = (gameId: string, day: string) => syncPrices({ db, gameId, now: new Date(`${day}T06:00Z`), sources: [source], signal: new AbortController().signal });
  return { db, sync };
}
/** Wert und Referenzen einer (Objekt, Variante) an Tag D, aufgelöst über Preis-Schlüssel und Manifest. */
function readFor(db: Db, manifest: GameManifest, itemId: string, variant: string, day: string) {
  const key = db.select().from(catalogPriceKey).where(and(eq(catalogPriceKey.itemId, itemId), eq(catalogPriceKey.variant, variant))).get()!;
  const refs = referenceFields(manifest, key.source, key.field)!;
  const series = (field: string) => ({ gameId: manifest.id, source: key.source, externalId: key.externalId, field });
  return withPriceRead(db, { day, maxAgeDays: 7 }, read => ({
    value: read.raw(series(key.field)).minor, admitted: read.admitted(series(key.field)).minor, ...(read.admitted(series(key.field)).held && { held: true }),
    suspects: read.history(series(key.field)).suspects.map(s => `${s.reference}:${s.counted}`),
    base: read.current(series(refs.base)).minor, confirm: refs.confirm ? read.current(series(refs.confirm)).minor : null,
    // Eine Referenz zählt nie als Wert: kein Verlauf, kein Roh- oder Summenwert.
    baseAsValue: [read.raw(series(refs.base)).minor, read.admitted(series(refs.base)).minor, read.history(series(refs.base)).points.length],
  }));
}

test('a delivered reference reaches the price file and the read for (object, variant, day), including foil and missing averages', async () => {
  const { db, sync } = await setup();
  expect((await sync('demo-game', '2026-10-24')).sources.cardmarket).toMatchObject({ status: 'ok' });
  expect((await sync('magic', '2026-10-24')).sources.cardmarket).toMatchObject({ status: 'ok' });
  const demo = manifestOf('demo-game'); const magic = manifestOf('magic');
  // Die Referenzen gehen in die Ausreißerentscheidung (Spec §5, ohne Gedächtnis): 1,23 € liegt höchstens 50 % unter avg7 2,34 €
  // und zählt; gegen avg7 3,45 € ist der Abstand größer, gezählt wird avg7.
  expect(readFor(db, demo, 'card-100001', 'plain', '2026-10-24')).toEqual({ value: 123, admitted: 123, base: 345, confirm: 234, suspects: [], baseAsValue: [null, null, 0] });
  expect(readFor(db, demo, 'card-100002', 'plain', '2026-10-24')).toEqual({ value: 123, admitted: 345, held: true, base: 567, confirm: 345, suspects: ['avg7:345'], baseAsValue: [null, null, 0] });
  // Fehlende (null) und 0-Durchschnitte sind „kein Wert“: nicht geprüft, der Rohwert zählt.
  expect(readFor(db, demo, 'card-100003', 'plain', '2026-10-24')).toMatchObject({ value: 123, admitted: 123, base: null, confirm: null, suspects: [] });
  expect(readFor(db, demo, 'card-100004', 'plain', '2026-10-24')).toMatchObject({ value: 123, admitted: 123, base: null, confirm: null, suspects: [] });
  // Foil liest die Foil-Durchschnitte desselben Produkts, nie die der Normal-Variante.
  expect(readFor(db, magic, 'magic-foil', 'foil', '2026-10-24')).toEqual({ value: 234, admitted: 234, base: 678, confirm: 456, suspects: [], baseAsValue: [null, null, 0] });
  // Gespeichert: Referenzen nur in price_current, Verlauf und Zeiträume nur für Wertfelder.
  const file = openPriceFileRead(pricesDirFor(db), 'magic')!; cleanup(() => file.close());
  expect(priceViews(file).prepare('SELECT external_id, field, value_minor FROM v_current ORDER BY field').all()).toEqual([
    { external_id: '100002', field: 'avg30-foil', value_minor: 678 }, { external_id: '100002', field: 'avg7-foil', value_minor: 456 }, { external_id: '100002', field: 'trend-foil', value_minor: 234 }]);
  expect(priceViews(file).prepare('SELECT field FROM v_value UNION ALL SELECT field FROM v_coverage').pluck().all()).toEqual(['trend-foil', 'trend-foil']);
  // Referenzfelder werden nie Preis-Schlüssel; der Umfang kommt allein aus dem Manifest.
  expect(db.select({ field: catalogPriceKey.field }).from(catalogPriceKey).all().filter(k => k.field.startsWith('avg'))).toEqual([]);
});

test('the current reference holds only for the latest ok stand and only while its value field is in scope', async () => {
  const { db, sync } = await setup(); const demo = manifestOf('demo-game');
  await sync('demo-game', '2026-10-23'); await sync('demo-game', '2026-10-24');
  expect(readFor(db, demo, 'card-100001', 'plain', '2026-10-23')).toMatchObject({ value: 123, base: null, confirm: null });
  expect(readFor(db, demo, 'card-100001', 'plain', '2026-10-24')).toMatchObject({ value: 123, base: 345, confirm: 234 });
  // Fehlt der Abruf am Folgetag, gilt der jüngste ok-Stand weiter (Altersregel); ein späterer ok-Stand ohne die Reihe beendet sie.
  expect(readFor(db, demo, 'card-100001', 'plain', '2026-10-25')).toMatchObject({ base: 345, confirm: 234 });
  db.delete(collectionEntry).where(eq(collectionEntry.id, 'entry-card-100001')).run();
  await sync('demo-game', '2026-10-25');
  expect(readFor(db, demo, 'card-100001', 'plain', '2026-10-25')).toMatchObject({ value: null, base: null, confirm: null });
});
