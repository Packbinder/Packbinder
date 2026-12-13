import { and, eq } from 'drizzle-orm';
import { expect, test } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { catalogDb, moduleFixture, setRecord, card } from '../../../tests/helpers/catalog';
import { collectionDb } from '../../../tests/helpers/collection';
import { CARD_ID, packageRows, testKeys, testPackage } from '../../../tests/helpers/catalog-package';
import { catalogCandidate, catalogCorrection, catalogItem, catalogPackageConflict, catalogPriceKey, catalogSet, catalogSourceKey } from '../db/schema/catalog';
import { catalogCorrectionProposal, collectionEntry } from '../db/schema/collection';
import type { Db } from '../db/client';
import { runInTransaction } from '../db/tx';
import type { PackageEntry } from './package-format';
import { applyCatalogAlias } from '../userdata/instance/catalog-alias';
import { applyBatch, createApplyRun } from './apply';
import { applyPackageMappings, importPackage } from './package-import';
import { revertCorrection, setCorrection } from './corrections';
const tmp = useTmpDir(); const cleanup = useCleanup();
const NOW = '2026-11-16T10:00:00.000Z';
const run = (game = moduleFixture) => createApplyRun(game, { now: new Date('2026-11-16T09:00:00Z') });
const item = (db: Db, id?: string) => (id ? db.select().from(catalogItem).where(eq(catalogItem.id, id)) : db.select().from(catalogItem)).get()!;
const correction = (db: Db, itemId: string, field: string) => db.select().from(catalogCorrection).where(and(eq(catalogCorrection.itemId, itemId), eq(catalogCorrection.field, field))).get();
const correct = (db: Db, itemId: string, field: string, value: string) => runInTransaction(db, tx => setCorrection(tx, itemId, field, value, NOW));
async function synced() {
  const db = await catalogDb(tmp(), cleanup); applyBatch(db, run(), [setRecord, card()]);
  return { db, card: item(db) };
}

test('a number correction moves number, number key and slug, keeps the source basis and marks the field as own', async () => {
  const { db, card: before } = await synced();
  expect(correct(db, before.id, 'number', 'TG30')).toBe('applied');
  expect(item(db)).toMatchObject({ id: before.id, number: 'TG30', numberKey: 'TG30', slug: before.slug.replace(/TG29$/, 'TG30') });
  expect(item(db).fieldOrigin.number).toBe('packbinder');
  expect(correction(db, before.id, 'number')).toMatchObject({ value: 'TG30', sourceValue: 'TG29', sourceOrigin: before.fieldOrigin.number, acceptedAt: NOW });
  // Eine ersetzende Korrektur behält die Quellbasis.
  correct(db, before.id, 'number', 'TG31');
  expect(correction(db, before.id, 'number')).toMatchObject({ value: 'TG31', sourceValue: 'TG29', sourceOrigin: before.fieldOrigin.number });
});

test('name corrections update the search text; an emptied German name stays empty', async () => {
  const { db, card: before } = await synced();
  correct(db, before.id, 'nameEn', 'Fixed Card'); correct(db, before.id, 'nameDe', '');
  expect(item(db)).toMatchObject({ nameEn: 'Fixed Card', nameDe: null, nameSearch: 'fixed card ' });
  expect(correction(db, before.id, 'nameDe')).toMatchObject({ value: '', sourceValue: 'Überraschung' });
});

test('acceptance 3: the next sync keeps every correction, follows the source basis and counts the card unchanged', async () => {
  const { db, card: before } = await synced();
  for (const [field, value] of [['number', 'TG30'], ['nameEn', 'Fixed Card'], ['nameDe', ''], ['rarity', 'Secret Rare'], ['variant:reverse', 'true']]) correct(db, before.id, field, value);
  const corrected = item(db);
  const again = run(); applyBatch(db, again, [card()]);
  expect(again.result().items).toMatchObject({ unchanged: 1, updated: 0, inserted: 0 });
  expect(item(db)).toEqual(corrected);
  // Die Quelle ändert den Namen: die Korrektur bleibt, die Quellbasis folgt.
  applyBatch(db, run(), [card({ nameEn: 'Source Renamed' })]);
  expect(item(db)).toMatchObject({ nameEn: 'Fixed Card', number: 'TG30', rarity: 'Secret Rare', variants: ['plain', 'reverse'] });
  expect(correction(db, before.id, 'nameEn')).toMatchObject({ value: 'Fixed Card', sourceValue: 'Source Renamed' });
  expect(db.select().from(catalogCandidate).all()).toEqual([]);
});

test('acceptance 3: a corrected sealed name survives its sync unchanged', async () => {
  const db = await catalogDb(tmp(), cleanup);
  const sealed = { type: 'sealed' as const, nameEn: 'Synthetic Box', category: { source: 'cardmarket', value: 'Box' }, keys: [{ source: 'demo-source', externalId: 'box' }], priceKeys: [], origin: { nameEn: 'demo-source' } };
  applyBatch(db, run(), [sealed]); const before = item(db);
  correct(db, before.id, 'nameEn', 'Synthetic Booster Box');
  const corrected = item(db); expect(corrected.slug).toBe('demo-game/products/synthetic-booster-box');
  const again = run(); applyBatch(db, again, [sealed]);
  expect(again.result().items.unchanged).toBe(1); expect(item(db)).toEqual(corrected);
});

test('acceptance 4: an occupied number is not applied', async () => {
  const { db, card: before } = await synced();
  applyBatch(db, run(), [card({ number: '2', sourceKeys: [{ source: 'demo-source', externalId: 'second' }], priceKeys: [] })]);
  expect(correct(db, before.id, 'number', '2')).toBe('number-taken');
  expect(item(db, before.id)).toEqual(before);
  expect(correction(db, before.id, 'number')).toBeUndefined();
});

test('acceptance 11: a number freed by correction can go to another card without a duplicate on the next sync', async () => {
  const db = await catalogDb(tmp(), cleanup);
  const a = card({ number: '1', sourceKeys: [{ source: 'demo-source', externalId: 'a' }], priceKeys: [] });
  const b = card({ number: '1', nameEn: 'Card B', sourceKeys: [{ source: 'demo-source', externalId: 'b' }], priceKeys: [] });
  // B ist eine bestehende Karte, der die Quelle die frei gewordene Nummer gibt (Beispiel Spec §4). Eine neue Karte ohne Beleg an der
  // Quellnummer von A wäre ein Kandidat (Abnahme 15).
  applyBatch(db, run(), [setRecord, a, { ...b, number: '3' }]); const cardA = db.select().from(catalogItem).where(eq(catalogItem.number, '1')).get()!;
  correct(db, cardA.id, 'number', '2');
  applyBatch(db, run(), [b]);
  expect(db.select().from(catalogCandidate).all()).toEqual([]);
  const next = run(); applyBatch(db, next, [a, b]);
  expect(db.select().from(catalogCandidate).all()).toEqual([]);
  expect(db.select({ id: catalogItem.id, number: catalogItem.number }).from(catalogItem).all().sort((x, y) => x.number!.localeCompare(y.number!)))
    .toEqual([{ id: expect.not.stringMatching(cardA.id), number: '1' }, { id: cardA.id, number: '2' }]);
  // Liefert die Quelle eine andere Karte mit der korrigierten Nummer, entsteht wie bisher ein Kandidat; die Korrektur bleibt.
  applyBatch(db, run(), [card({ number: '2', nameEn: 'Card C', sourceKeys: [{ source: 'demo-source', externalId: 'c' }], priceKeys: [] })]);
  expect(db.select().from(catalogCandidate).all().map(c => c.reason)).toEqual(['Dublette']);
  expect(item(db, cardA.id).number).toBe('2');
});

test('acceptance 14: two variant additions are independent and both survive the next sync', async () => {
  const wide = { ...moduleFixture, manifest: { ...moduleFixture.manifest, variants: [...moduleFixture.manifest.variants, { id: 'holo', names: { de: 'Holo', en: 'Holo' } }] } };
  const db = await catalogDb(tmp(), cleanup); applyBatch(db, run(wide), [setRecord, card()]); const before = item(db);
  correct(db, before.id, 'variant:reverse', 'true'); correct(db, before.id, 'variant:holo', 'true');
  expect(item(db).variants).toEqual(['plain', 'holo', 'reverse']);
  applyBatch(db, run(wide), [card()]);
  expect(item(db).variants).toEqual(['plain', 'holo', 'reverse']);
  expect(correction(db, before.id, 'variant:holo')).toMatchObject({ value: 'true', sourceValue: null });
});

test('acceptance 15: a new primary key after a number correction stays the same card with proof and becomes a candidate without', async () => {
  const { db, card: before } = await synced();
  correct(db, before.id, 'number', 'TG30'); correct(db, before.id, 'nameEn', 'Fixed Card');
  // Mit Beleg (Cardmarket-Schlüssel gehört der Karte): dieselbe Karte, die Korrekturen gelten weiter.
  applyBatch(db, run(), [card({ sourceKeys: [{ source: 'demo-source', externalId: 'new-primary' }, { source: 'cardmarket', externalId: '100' }] })]);
  expect(db.select().from(catalogItem).all()).toMatchObject([{ id: before.id, number: 'TG30', nameEn: 'Fixed Card' }]);
  expect(db.select().from(catalogSourceKey).where(eq(catalogSourceKey.source, 'demo-source')).all()).toMatchObject([{ itemId: before.id, externalId: 'new-primary' }]);
  expect(db.select().from(catalogCandidate).all()).toEqual([]);
  // Ohne Beleg: ein Kandidat, nie ein zweites Objekt.
  applyBatch(db, run(), [card({ sourceKeys: [{ source: 'demo-source', externalId: 'unproved' }], priceKeys: [] })]);
  expect(db.select().from(catalogItem).all()).toHaveLength(1);
  expect(db.select().from(catalogCandidate).all().map(c => c.reason)).toEqual(['Dublette']);
});

const packageOpts = () => ({ games: ['demo-game'], keysDir: testKeys, signal: new AbortController().signal });
function packageCard(patch: Partial<PackageEntry> = {}): PackageEntry {
  const row = packageRows()[1];
  return { ...row, fields: { ...row.fields, nameDe: { value: 'Synthetische Karte', origin: 'demo-source' } }, ...patch } as PackageEntry;
}
async function packaged() {
  const db = await catalogDb(tmp(), cleanup);
  await importPackage(db, await testPackage(tmp(), { rows: [packageRows()[0], packageCard()] }), packageOpts());
  return db;
}

test('acceptance 3 and 12: corrections hold after a package import, also an emptied German name', async () => {
  const db = await packaged();
  correct(db, CARD_ID, 'nameDe', ''); correct(db, CARD_ID, 'rarity', 'Rare');
  const corrected = item(db, CARD_ID); expect(corrected.nameDe).toBeNull();
  // Jeder Stapel wendet die Korrekturen seiner Objekte in derselben Transaktion an.
  applyPackageMappings(db, { gameId: 'demo-game', version: '20261020.2', revocations: [], entries: [packageCard()] });
  expect(item(db, CARD_ID)).toMatchObject({ nameDe: null, rarity: 'Rare', nameSearch: corrected.nameSearch });
  await importPackage(db, await testPackage(tmp(), { rows: [packageRows()[0], packageCard()], version: '20261020.3' }), packageOpts());
  expect(item(db, CARD_ID)).toMatchObject({ nameDe: null, rarity: 'Rare' });
});

test('acceptance 12: an import aborted after the first batch leaves every confirmed batch corrected', async () => {
  const db = await catalogDb(tmp(), cleanup);
  const ids = Array.from({ length: 150 }, (_, n) => `01K8${String(n + 10).padStart(22, '0')}`);
  const rows = (version: string) => [packageRows()[0], ...ids.map((id, n) => packageCard({ id, numberKey: String(n), keys: [{ source: 'demo-source', externalId: `${version}-card-${n}`, status: 'active' }],
    fields: { ...packageCard().fields, number: { value: String(n), origin: 'demo-source' } } }))];
  await importPackage(db, await testPackage(tmp(), { rows: rows('a') }), packageOpts());
  correct(db, ids[5], 'nameDe', ''); correct(db, ids[120], 'nameDe', '');
  const controller = new AbortController();
  await expect(importPackage(db, await testPackage(tmp(), { rows: rows('b'), version: '20261020.2' }), { ...packageOpts(), signal: controller.signal, afterBatch: () => controller.abort() })).rejects.toThrow();
  // Der erste Stapel ist geschrieben (neuer Schlüssel) und korrigiert; der zweite unverändert und weiter korrigiert.
  expect(db.select().from(catalogSourceKey).where(and(eq(catalogSourceKey.itemId, ids[5]), eq(catalogSourceKey.externalId, 'b-card-5'))).get()).toBeTruthy();
  expect(item(db, ids[5]).nameDe).toBeNull(); expect(item(db, ids[120]).nameDe).toBeNull();
  expect(item(db, ids[6]).nameDe).toBe('Synthetische Karte');
});

test('acceptance 16: a package entry for a card corrected away from its number does not collide with the card now holding it', async () => {
  const db = await packaged();
  correct(db, CARD_ID, 'number', '2');
  const local = { ...item(db, CARD_ID), id: 'l_synthetic-b', number: '1', numberKey: '1', slug: 'demo-game/SET/1', nameEn: 'Card B' };
  db.insert(catalogItem).values(local).run();
  applyPackageMappings(db, { gameId: 'demo-game', version: '20261020.2', revocations: [], entries: [packageCard({
    keys: [{ source: 'demo-source', externalId: 'card-1', status: 'active' }, { source: 'demo-alt', externalId: 'alt-1', status: 'active' }],
    priceKeys: [{ variant: 'normal', source: 'demo-alt', externalId: 'alt-1', field: 'trend' }] })] });
  expect(db.select().from(catalogPackageConflict).all()).toEqual([]);
  expect(db.select().from(catalogSourceKey).where(eq(catalogSourceKey.externalId, 'alt-1')).get()?.itemId).toBe(CARD_ID);
  expect(db.select().from(catalogPriceKey).where(eq(catalogPriceKey.externalId, 'alt-1')).get()?.itemId).toBe(CARD_ID);
  expect(item(db, CARD_ID).number).toBe('2');
  // Ein neuer Eintrag mit der korrigierten Nummer kollidiert weiter (die Nummer ist belegt).
  applyPackageMappings(db, { gameId: 'demo-game', version: '20261020.2', revocations: [], entries: [packageCard({ id: '01K80000000000000000000009', numberKey: '2', keys: [{ source: 'demo-source', externalId: 'card-9', status: 'active' }], priceKeys: [] })] });
  expect(db.select().from(catalogPackageConflict).all().map(c => c.reason)).toEqual(['Identitätskollision']);
});

const OLD = '01K80000000000000000000003';
async function aliasPair() {
  const d = await collectionDb(tmp(), cleanup); const { db } = d;
  db.update(catalogItem).set({ id: OLD, variants: ['plain'] }).where(eq(catalogItem.id, d.item.id)).run();
  const old = item(db, OLD);
  db.insert(catalogItem).values({ ...old, id: CARD_ID, numberKey: '2', number: '2', slug: 'demo-game/demo-set/2', variants: ['plain'], nameEn: 'Synthetic target', rarity: 'Common',
    fieldOrigin: { ...old.fieldOrigin, rarity: 'demo-source' } }).run();
  db.delete(catalogSourceKey).run(); db.delete(catalogPriceKey).run();
  const alias = () => runInTransaction(db, tx => applyCatalogAlias(tx, 'demo-game', 'test', { oldId: OLD, newId: CARD_ID, reason: 'Synthetic duplicate', createdAt: NOW }));
  return { ...d, alias };
}

test('acceptance 13: corrections and proposals follow the alias target; a target correction of the same field wins; variants unite', async () => {
  const { db, alias } = await aliasPair();
  correct(db, OLD, 'nameEn', 'Old fix'); correct(db, OLD, 'rarity', 'Old rare'); correct(db, OLD, 'variant:reverse', 'true');
  correct(db, CARD_ID, 'nameEn', 'Target fix');
  const proposal = (id: string, userId: string, itemId: string, field: string) => ({ id, userId, itemId, field, value: `${id} value`, createdAt: NOW });
  db.insert(catalogCorrectionProposal).values([proposal('p-old-b', 'b', OLD, 'nameDe'), proposal('p-new-b', 'b', CARD_ID, 'nameDe'), proposal('p-old-c', 'c', OLD, 'rarity')]).run();
  expect(alias()).toBe(true);
  expect(item(db, CARD_ID)).toMatchObject({ nameEn: 'Target fix', rarity: 'Old rare', variants: ['plain', 'reverse'] });
  expect(correction(db, CARD_ID, 'rarity')).toMatchObject({ value: 'Old rare', sourceValue: 'Common', sourceOrigin: 'demo-source' });
  expect(db.select().from(catalogCorrection).where(eq(catalogCorrection.itemId, OLD)).all()).toEqual([]);
  expect(db.select({ id: catalogCorrectionProposal.id, itemId: catalogCorrectionProposal.itemId }).from(catalogCorrectionProposal).all().sort((x, y) => x.id.localeCompare(y.id)))
    .toEqual([{ id: 'p-new-b', itemId: CARD_ID }, { id: 'p-old-c', itemId: CARD_ID }]);
});

test('acceptance 17: an alias with a used variant added at the old object succeeds; a transferred correction reverts to the target value', async () => {
  const { db, alias } = await aliasPair();
  correct(db, OLD, 'variant:reverse', 'true'); correct(db, OLD, 'rarity', 'Old rare');
  db.insert(collectionEntry).values({ id: 'entry-reverse', userId: 'b', itemId: OLD, quantity: 1, language: 'en', variant: 'reverse', condition: 'NM', createdAt: NOW, updatedAt: NOW }).run();
  expect(alias()).toBe(true);
  expect(db.select().from(collectionEntry).where(eq(collectionEntry.id, 'entry-reverse')).get()).toMatchObject({ itemId: CARD_ID, variant: 'reverse' });
  runInTransaction(db, tx => revertCorrection(tx, CARD_ID, 'rarity'));
  expect(item(db, CARD_ID)).toMatchObject({ rarity: 'Common' }); expect(item(db, CARD_ID).fieldOrigin.rarity).toBe('demo-source');
  expect(() => runInTransaction(db, tx => revertCorrection(tx, CARD_ID, 'variant:reverse'))).toThrow(expect.objectContaining({ body: expect.objectContaining({ code: 'VARIANT_IN_USE' }) }));
  expect(correction(db, CARD_ID, 'variant:reverse')).toBeTruthy();
});

test('an alias drops a transferred number correction whose number is taken at the target and logs it', async () => {
  const { db, alias } = await aliasPair();
  const otherSet = { ...db.select().from(catalogSet).get()!, id: 'l_other-set', code: 'OTHER', slug: 'demo-game/OTHER' };
  db.insert(catalogSet).values(otherSet).run();
  db.update(catalogItem).set({ setId: otherSet.id }).where(eq(catalogItem.id, OLD)).run();
  db.insert(catalogItem).values({ ...item(db, CARD_ID), id: 'l_holder', number: '7', numberKey: '7', slug: 'demo-game/demo-set/7' }).run();
  correct(db, OLD, 'number', '7');
  expect(alias()).toBe(true);
  expect(item(db, CARD_ID).number).toBe('2'); expect(correction(db, CARD_ID, 'number')).toBeUndefined();
  expect(db.select().from(catalogPackageConflict).all().map(c => c.reason)).toEqual(['alias-correction-number']);
});

// Gegenlesen Codex (high): A von 1 auf 2 korrigiert, B trägt laut Quelle die 1; A kommt mit neuem Primärschlüssel und seinem Cardmarket-Schlüssel
// als Beleg zurück. Die Suche über die Quellbasis greift auch, wenn an der Quellnummer schon B steht; der Beleg entscheidet (Abnahme 11 und 15).
test('acceptance 11 and 15: with proof a new primary key finds the number-corrected card even when another card holds its source number', async () => {
  const db = await catalogDb(tmp(), cleanup);
  const a = card({ number: '1', sourceKeys: [{ source: 'demo-source', externalId: 'a' }, { source: 'cardmarket', externalId: '100' }] });
  const b = card({ number: '1', nameEn: 'Card B', sourceKeys: [{ source: 'demo-source', externalId: 'b' }], priceKeys: [] });
  applyBatch(db, run(), [setRecord, a, { ...b, number: '3' }]);
  const cardA = db.select().from(catalogItem).where(eq(catalogItem.number, '1')).get()!;
  correct(db, cardA.id, 'number', '2');
  applyBatch(db, run(), [b]);
  applyBatch(db, run(), [{ ...a, sourceKeys: [{ source: 'demo-source', externalId: 'a-new' }, { source: 'cardmarket', externalId: '100' }] }]);
  expect(db.select().from(catalogCandidate).all()).toEqual([]);
  expect(db.select().from(catalogItem).all()).toHaveLength(2);
  expect(item(db, cardA.id).number).toBe('2');
  expect(db.select().from(catalogSourceKey).where(eq(catalogSourceKey.externalId, 'a-new')).get()?.itemId).toBe(cardA.id);
  expect(db.select().from(catalogItem).where(eq(catalogItem.number, '1')).get()?.nameEn).toBe('Card B');
  // Ohne Beleg bleibt es ein Kandidat.
  applyBatch(db, run(), [{ ...a, sourceKeys: [{ source: 'demo-source', externalId: 'unproved' }], priceKeys: [] }]);
  expect(db.select().from(catalogCandidate).all().map(c => c.reason)).toEqual(['Dublette']);
  expect(db.select().from(catalogItem).all()).toHaveLength(2);
});

// Gegenlesen Codex (medium): Liefert die Quelle eine ergänzte Variante inzwischen selbst, bleibt sie nach der Rücknahme (aktueller Quellstand).
test('reverting a variant addition keeps the variant once the source lists it, and removes it otherwise', async () => {
  const { db, card: before } = await synced();
  correct(db, before.id, 'variant:reverse', 'true');
  applyBatch(db, run(), [card({ variants: ['plain', 'reverse'] })]);
  expect(correction(db, before.id, 'variant:reverse')).toMatchObject({ sourceValue: 'true' });
  runInTransaction(db, tx => revertCorrection(tx, before.id, 'variant:reverse'));
  expect(item(db).variants).toEqual(['plain', 'reverse']);
  expect(correction(db, before.id, 'variant:reverse')).toBeUndefined();
  // Führt die Quelle sie nicht, fällt sie mit der Rücknahme weg.
  applyBatch(db, run(), [card()]);
  correct(db, before.id, 'variant:reverse', 'true');
  runInTransaction(db, tx => revertCorrection(tx, before.id, 'variant:reverse'));
  expect(item(db).variants).toEqual(['plain']);
});
