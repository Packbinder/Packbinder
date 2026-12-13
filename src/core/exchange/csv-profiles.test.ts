import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { COLLECTR_HEADER, csvFile, DRAGONSHIELD_HEADERS, DRAGONSHIELD_PREAMBLE, MANABOX_HEADERS } from '../../../tests/fixtures/foreign-csv';
import { numberKey } from '../catalog/ids';
import { catalogGame, catalogItem, catalogSet } from '../db/schema/catalog';
import { importPending, orderImportKey } from '../db/schema/collection';
import { accountCurrency } from '../db/schema/pricing';
import { mainCurrency } from '../pricing/currency';
import { setSourceEnabled } from '../settings';
import { importCsv } from './csv-import';

const tmp = useTmpDir(); const cleanup = useCleanup();
beforeEach(() => { vi.useFakeTimers({ now: new Date('2026-11-23T12:00:00Z'), toFake: ['Date'] }); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

// Spec Fremd-Import §2–§4: Dateien aus ManaBox, Dragon Shield und Collectr landen unverändert in „Zu klären“. Testdateien und Katalog sind erfunden.
type D = Awaited<ReturnType<typeof collectionDb>>;
/** Eingeschaltetes Spiel mit einem Set und einer Karte; Set-Code und Nummer wie in der Datei, der Name absichtlich anders. */
function catalogCard(d: D, gameId: string, code: string, number: string, variants: string[]) {
  d.db.insert(catalogGame).values({ id: gameId, kind: 'full', enabled: true, updatedAt: 'now' }).onConflictDoUpdate({ target: catalogGame.id, set: { enabled: true } }).run();
  d.db.insert(catalogSet).values({ id: `${gameId}-set`, gameId, code, slug: `${gameId}/synthetic`, nameEn: 'Synthetic Set', createdAt: 'now', updatedAt: 'now' }).run();
  d.db.insert(catalogItem).values({ id: `${gameId}-card`, gameId, kind: 'card', setId: `${gameId}-set`, number, numberKey: numberKey(number), slug: `${gameId}/synthetic/1`,
    nameEn: 'Synthetic Catalog Card', nameSearch: 'synthetic catalog card', variants, fieldOrigin: {}, createdAt: 'now', updatedAt: 'now' }).run();
  return `${gameId}-card`;
}
async function setup() {
  const d = await collectionDb(tmp(), cleanup);
  return { ...d, magic: catalogCard(d, 'magic', 'SYN', '741z', ['nonfoil', 'foil', 'etched']), pokemon: catalogCard(d, 'pokemon', 'SM2', '21', ['normal', 'holo', 'reverse']) };
}
const rowsOf = (d: D) => d.db.select().from(importPending).where(eq(importPending.userId, 'a')).all();
const keysOf = (d: D) => d.db.select().from(orderImportKey).where(eq(orderImportKey.userId, 'a')).all().map(k => k.key);
const bytes = (text: string) => new TextEncoder().encode(text);
const failure = async (run: Promise<unknown>) => run.then(() => null, (e: { body?: { code?: string } }) => e.body?.code);

const manaboxRow = { 'Binder Name': 'Synthetic Binder', 'Binder Type': 'binder', Name: 'Synthetic, Card', 'Set code': 'SYN', 'Set name': 'Synthetic Set', 'Collector number': '741z', Foil: 'normal',
  Rarity: 'mythic', Quantity: '2', 'ManaBox ID': '1', 'Scryfall ID': '00000000-0000-4000-8000-000000000000', 'Purchase price': '0.47', Misprint: 'false', Altered: 'false', Signed: 'false',
  Condition: 'near_mint', Language: 'de', Proxy: 'false', 'Purchase price currency': 'USD', Added: '2026-02-05T20:44:45.815Z' };

test.each([
  [20, ['Binder Name', 'Binder Type', 'Set name', 'Rarity', 'ManaBox ID', 'Scryfall ID', 'Misprint', 'Altered', 'Signed'], '2026-02-05'],
  [18, ['Set name', 'Rarity', 'ManaBox ID', 'Scryfall ID', 'Misprint', 'Altered', 'Signed'], '2026-02-05'],
  [17, ['Binder Name', 'Binder Type', 'Set name', 'Rarity', 'ManaBox ID', 'Scryfall ID', 'Misprint', 'Altered'], null],
  [15, ['Set name', 'Rarity', 'ManaBox ID', 'Scryfall ID', 'Misprint', 'Altered'], null],
] as const)('ManaBox with %i columns: recognized, matched over set code and number, values mapped', async (columns, ignored, purchaseDate) => {
  const d = await setup();
  const file = csvFile(MANABOX_HEADERS[columns], [manaboxRow]);
  const preview = await importCsv(d.a, bytes(file), { dryRun: true });
  expect(preview).toMatchObject({ status: 'preview', profile: 'manabox', skippedRows: 0, counts: { rows: 1, new: 1, matched: 1, errors: 0 }, errors: [], ignoredColumns: ignored, saleColumns: [] });
  expect(rowsOf(d)).toEqual([]);
  await importCsv(d.a, bytes(file));
  expect(rowsOf(d)).toMatchObject([{ reason: 'csv', kind: 'card', gameId: 'magic', name: 'Synthetic, Card', setName: 'SYN', number: '741z', condition: 'NM', language: 'de', quantity: 2,
    purchaseMinor: 47, purchaseCurrency: 'USD', purchaseDate, status: 'active', itemId: d.magic, note: '' }]);
  expect(keysOf(d)).toEqual([expect.stringMatching(/^csv:manabox:[0-9a-f]{64}$/)]);
  expect((await importCsv(d.a, bytes(file))).counts).toMatchObject({ new: 0, alreadyImported: 1 });
});

test.each([
  ['mint', 'MT'], ['near_mint', 'NM'], ['excellent', 'EX'], ['good', 'GD'], ['light_played', 'LP'], ['played', 'PL'], ['poor', 'PO'],
])('ManaBox condition %s is %s', async (raw, condition) => {
  const d = await setup();
  await importCsv(d.a, bytes(csvFile(MANABOX_HEADERS[18], [{ ...manaboxRow, Condition: raw }])));
  expect(rowsOf(d)[0].condition).toBe(condition);
});

test('ManaBox row errors: unknown condition, a language the game lacks, an unclear price, an unknown currency', async () => {
  const d = await setup();
  const result = await importCsv(d.a, bytes(csvFile(MANABOX_HEADERS[18], [
    { ...manaboxRow, Condition: 'lightly_played' }, { ...manaboxRow, Language: 'zh_CN' }, { ...manaboxRow, Language: 'xx' },
    { ...manaboxRow, 'Purchase price': '1,234.50' }, { ...manaboxRow, 'Purchase price currency': 'XYZ' }, { ...manaboxRow, Name: 'Gut', Language: 'JA' },
  ])), { dryRun: true });
  expect(result.counts).toMatchObject({ rows: 6, new: 1, errors: 5 });
  expect(result.errors).toEqual([
    { line: 2, field: 'condition', code: 'CSV_INVALID_CONDITION' }, { line: 3, field: 'language', code: 'INVALID_LANGUAGE' }, { line: 4, field: 'language', code: 'INVALID_LANGUAGE' },
    { line: 5, field: 'price', code: 'INVALID_PRICE' }, { line: 6, field: 'currency', code: 'INVALID_CURRENCY' },
  ]);
});

test('ManaBox: a proxy is a note and a hint; a name alone never matches; the set code in any case does', async () => {
  const d = await setup();
  const result = await importCsv(d.a, bytes(csvFile(MANABOX_HEADERS[20], [
    { ...manaboxRow, Name: 'Proxy', Proxy: 'true' }, { ...manaboxRow, Name: 'Synthetic Catalog Card', 'Set code': 'XXX' }, { ...manaboxRow, Name: 'Klein', 'Set code': 'syn', 'Purchase price': '', 'Purchase price currency': '' },
  ])));
  expect(result).toMatchObject({ counts: { new: 3, matched: 2 }, hints: { proxy: 1, price: 0 } });
  expect(rowsOf(d).map(r => [r.name, r.itemId, r.note, r.purchaseMinor, r.purchaseCurrency])).toEqual([
    ['Proxy', d.magic, 'Proxy laut Datei', 47, 'USD'], ['Synthetic Catalog Card', null, '', 47, 'USD'], ['Klein', d.magic, '', null, 'EUR']]);
});

// Spec §2: Packbinder rät nie eine Währung, auch nicht bei leerer Zelle in der Währungsspalte.
test('ManaBox: a price with an empty currency cell is not taken, only noted', async () => {
  const d = await setup();
  const result = await importCsv(d.a, bytes(csvFile(MANABOX_HEADERS[18], [{ ...manaboxRow, 'Purchase price': '12.50', 'Purchase price currency': '' }])));
  expect(result.hints).toMatchObject({ price: 1 });
  expect(rowsOf(d).map(r => [r.purchaseMinor, r.purchaseCurrency, r.note])).toEqual([[null, 'EUR', 'Kaufpreis laut Datei: 12.50, ohne Währung']]);
});

test('ManaBox belongs to the game of the module, whatever the form says; with that game off it is a row error', async () => {
  const d = await setup();
  await importCsv(d.a, bytes(csvFile(MANABOX_HEADERS[15], [manaboxRow])), { gameId: 'pokemon' });
  expect(rowsOf(d).map(r => r.gameId)).toEqual(['magic']);
  d.db.update(catalogGame).set({ enabled: false }).where(eq(catalogGame.id, 'magic')).run();
  expect((await importCsv(d.a, bytes(csvFile(MANABOX_HEADERS[15], [{ ...manaboxRow, Name: 'Aus' }])), { dryRun: true })).errors).toEqual([{ line: 2, field: 'game', code: 'UNKNOWN_GAME' }]);
});

test('the same row with another print is another row; the key holds the raw print', async () => {
  const d = await setup();
  const file = csvFile(MANABOX_HEADERS[15], [manaboxRow, { ...manaboxRow, Foil: 'foil' }, { ...manaboxRow, Foil: 'etched' }]);
  expect((await importCsv(d.a, bytes(file))).counts).toMatchObject({ new: 3 });
  expect(new Set(keysOf(d)).size).toBe(3);
  expect((await importCsv(d.a, bytes(csvFile(MANABOX_HEADERS[15], [{ ...manaboxRow, Foil: 'foil' }])))).counts).toMatchObject({ new: 0, alreadyImported: 1 });
});

const dragonRow = { 'Folder Name': 'Synthetic Folder', Quantity: '1', 'Trade Quantity': '0', 'Card Name': 'Synthetic, Dragon', 'Set Code': 'SYN', 'Set Name': 'Synthetic Set', 'Card Number': '741Z',
  Condition: 'NearMint', Printing: 'Foil', Language: 'German', 'Price Bought': '0.45', 'Date Bought': '2022-09-19' };

test('Dragon Shield Magic with the sep preamble: recognized, matched, the price kept only as a note', async () => {
  const d = await setup();
  const file = csvFile(DRAGONSHIELD_HEADERS.tcgplayer, [dragonRow, { ...dragonRow, 'Card Name': 'Ohne Preis', 'Price Bought': '0.00' }, { ...dragonRow, 'Card Name': 'Leer', 'Price Bought': '' }], DRAGONSHIELD_PREAMBLE, '\r\n');
  const result = await importCsv(d.a, bytes(file), { gameId: 'magic' });
  expect(result).toMatchObject({ profile: 'dragonshield', skippedRows: 0, counts: { rows: 3, new: 3, matched: 3, errors: 0 }, hints: { price: 1, proxy: 0 },
    ignoredColumns: ['Folder Name', 'Trade Quantity', 'Set Name', 'LOW', 'MID', 'MARKET'] });
  expect(rowsOf(d).map(r => [r.name, r.gameId, r.itemId, r.setName, r.number, r.condition, r.language, r.purchaseMinor, r.purchaseCurrency, r.purchaseDate, r.note])).toEqual([
    ['Synthetic, Dragon', 'magic', d.magic, 'SYN', '741Z', 'NM', 'de', null, 'EUR', '2022-09-19', 'Kaufpreis laut Datei: 0.45, ohne Währung'],
    ['Ohne Preis', 'magic', d.magic, 'SYN', '741Z', 'NM', 'de', null, 'EUR', '2022-09-19', ''],
    ['Leer', 'magic', d.magic, 'SYN', '741Z', 'NM', 'de', null, 'EUR', '2022-09-19', '']]);
  expect(keysOf(d).every(k => /^csv:dragonshield:[0-9a-f]{64}$/.test(k))).toBe(true);
});

test('Dragon Shield in UTF-16LE without BOM, Cardmarket columns: row errors keep the line numbers of the file', async () => {
  const d = await setup();
  const file = csvFile(DRAGONSHIELD_HEADERS.cardmarket, [
    dragonRow, { ...dragonRow, Condition: 'Bad' }, { ...dragonRow, Language: 'Simplified Chinese' }, { ...dragonRow, Language: 'Klingon' }, { ...dragonRow, 'Date Bought': '9/19/2022' },
  ], DRAGONSHIELD_PREAMBLE, '\r\n');
  const result = await importCsv(d.a, new Uint8Array(Buffer.from(file, 'utf16le')), { gameId: 'magic', dryRun: true });
  expect(result).toMatchObject({ profile: 'dragonshield', counts: { rows: 5, new: 1, matched: 1, errors: 4 }, ignoredColumns: ['Folder Name', 'Trade Quantity', 'Set Name', 'AVG', 'LOW', 'TREND'] });
  expect(result.errors).toEqual([
    { line: 4, field: 'condition', code: 'CSV_INVALID_CONDITION' }, { line: 5, field: 'language', code: 'INVALID_LANGUAGE' }, { line: 6, field: 'language', code: 'INVALID_LANGUAGE' },
    { line: 7, field: 'date', code: 'INVALID_DATE' }]);
});

test.each([
  ['Mint', 'MT'], ['NearMint', 'NM'], ['Excellent', 'EX'], ['Good', 'GD'], ['LightPlayed', 'LP'], ['Played', 'PL'], ['Poor', 'PO'],
])('Dragon Shield condition %s is %s', async (raw, condition) => {
  const d = await setup();
  await importCsv(d.a, bytes(csvFile(DRAGONSHIELD_HEADERS.tcgplayer, [{ ...dragonRow, Condition: raw }], DRAGONSHIELD_PREAMBLE)), { gameId: 'magic' });
  expect(rowsOf(d)[0].condition).toBe(condition);
});

test.each([
  ['English', 'en'], ['German', 'de'], ['French', 'fr'], ['Italian', 'it'], ['Spanish', 'es'], ['Portuguese', 'pt'], ['Japanese', 'ja'], ['Korean', 'ko'], ['Chinese', 'zh-Hans'],
  ['Simplified Chinese', 'zh-Hans'], ['Traditional Chinese', 'zh-Hant'],
])('Dragon Shield language %s is %s for a game that has it', async (raw, language) => {
  const d = await setup();
  await importCsv(d.a, bytes(csvFile(DRAGONSHIELD_HEADERS.tcgplayer, [{ ...dragonRow, Language: raw }], DRAGONSHIELD_PREAMBLE)), { gameId: 'pokemon' });
  expect(rowsOf(d)[0].language).toBe(language);
});

test('Dragon Shield needs the game from the form before any row; for Pokémon set and number stay a hint', async () => {
  const d = await setup();
  const file = csvFile(DRAGONSHIELD_HEADERS.tcgplayer, [{ ...dragonRow, 'Set Code': 'SM2', 'Card Number': '21', Printing: 'Normal', Language: 'English' }], DRAGONSHIELD_PREAMBLE);
  expect(await failure(importCsv(d.a, bytes(file), { dryRun: true }))).toBe('CSV_GAME_REQUIRED');
  expect(await failure(importCsv(d.a, bytes(file), { gameId: 'unknown-game', dryRun: true }))).toBe('UNKNOWN_GAME');
  const result = await importCsv(d.a, bytes(file), { gameId: 'pokemon' });
  expect(result.counts).toMatchObject({ new: 1, matched: 0 });
  expect(rowsOf(d).map(r => [r.gameId, r.setName, r.number, r.itemId, r.language])).toEqual([['pokemon', 'SM2', '21', null, 'en']]);
});

const collectrRow = { 'Portfolio Name': 'Synthetic Portfolio', Category: 'Pokemon', Set: 'SM2', 'Product Name': 'Synthetic Pocket Card', 'Card Number': '21', Rarity: 'Rare', Variance: 'Holofoil',
  Grade: 'Ungraded', 'Card Condition': 'Near Mint', 'Average Cost Paid': '12.5', Quantity: '1', 'Market Price (As of 2026-08-26)': '3.21', 'Price Override': '', Watchlist: 'false',
  'Date Added': '2026-08-01', Notes: 'Synthetic note' };

test('Collectr: one file with a card, sealed, graded, a watchlist row and two row errors; nothing is matched', async () => {
  const d = await setup();
  const file = csvFile(COLLECTR_HEADER, [
    collectrRow,
    { ...collectrRow, 'Product Name': 'Synthetic Booster Box', 'Card Number': '', Rarity: '', Variance: 'Normal', 'Average Cost Paid': '0.0000' },
    { ...collectrRow, 'Product Name': 'Synthetic Graded', Grade: 'PSA 10.0 GEM - MT', 'Average Cost Paid': '0' },
    { ...collectrRow, 'Product Name': 'Synthetic Wish', Watchlist: 'true' },
    { ...collectrRow, 'Product Name': 'Anderes Spiel', Category: 'One Piece' },
    { ...collectrRow, 'Product Name': 'Bespielt', 'Card Condition': 'Lightly Played' },
  ]);
  const result = await importCsv(d.a, bytes(file));
  expect(result).toMatchObject({ profile: 'collectr', skippedRows: 1, counts: { rows: 6, new: 3, matched: 0, errors: 2 }, hints: { price: 1, proxy: 0 },
    ignoredColumns: ['Portfolio Name', 'Rarity', 'Market Price (As of 2026-08-26)', 'Price Override', 'Notes'] });
  expect(result.errors).toEqual([{ line: 6, field: 'game', code: 'UNKNOWN_GAME' }, { line: 7, field: 'condition', code: 'CSV_INVALID_CONDITION' }]);
  expect(rowsOf(d).map(r => [r.name, r.kind, r.gameId, r.setName, r.number, r.condition, r.language, r.purchaseMinor, r.purchaseDate, r.gradeCompany, r.gradeLabel, r.itemId, r.note])).toEqual([
    ['Synthetic Pocket Card', 'card', 'pokemon', 'SM2', '21', 'NM', null, null, '2026-08-01', null, null, null, 'Kaufpreis laut Datei: 12.5, ohne Währung'],
    ['Synthetic Booster Box', 'sealed', 'pokemon', 'SM2', null, null, null, null, '2026-08-01', null, null, null, ''],
    ['Synthetic Graded', 'card', 'pokemon', 'SM2', '21', 'NM', null, null, '2026-08-01', 'PSA', '10.0', null, '']]);
  expect(keysOf(d).every(k => /^csv:collectr:[0-9a-f]{64}$/.test(k))).toBe(true);
  expect((await importCsv(d.a, bytes(file), { dryRun: true })).counts).toMatchObject({ new: 0, alreadyImported: 3 });
});

test('Collectr: an unknown grading company is a row error, a graded sealed product too', async () => {
  const d = await setup();
  const result = await importCsv(d.a, bytes(csvFile(COLLECTR_HEADER, [
    { ...collectrRow, Grade: 'XYZ 9 Mint' }, { ...collectrRow, 'Card Number': '', Grade: 'BGS 9.5 Gem Mint' }])), { dryRun: true });
  expect(result.errors).toEqual([{ line: 2, field: 'grading', code: 'INVALID_GRADE_COMPANY' }, { line: 3, field: 'grading', code: 'NOT_GRADABLE' }]);
});

// Abnahme 5: Das eigene Format bleibt, wie es ist.
test('the own format is not a profile: unknown conditions stay as they were, an empty currency is the main currency', async () => {
  const d = await setup();
  const result = await importCsv(d.a, bytes('Name;Menge;Spiel;Zustand;Kaufpreis\nA;1;demo-game;near_mint;1,00\n'));
  expect(result).toMatchObject({ profile: null, skippedRows: 0, hints: { price: 0, proxy: 0, variant: 0 }, errors: [] });
  expect(rowsOf(d).map(r => [r.condition, r.purchaseMinor, r.purchaseCurrency])).toEqual([['near_mint', 100, 'EUR']]);
  expect(keysOf(d)).toEqual([expect.stringMatching(/^csv:[0-9a-f]{64}$/)]);
});

// Spec Fremd-Import §2 (Druck): über das Modul (`imports.<profil>.variant`); ohne Abbildung bleibt der Rohwert als `variant_hint` erhalten.
test.each([
  ['normal', 'nonfoil'], ['foil', 'foil'], ['etched', 'etched'], ['Foil', 'foil'],
])('ManaBox print %s is the Magic variant %s', async (raw, variant) => {
  const d = await setup();
  const result = await importCsv(d.a, bytes(csvFile(MANABOX_HEADERS[15], [{ ...manaboxRow, Foil: raw }])));
  expect(result.hints).toMatchObject({ variant: 0 });
  expect(rowsOf(d).map(r => [r.variant, r.variantHint])).toEqual([[variant, null]]);
});

test.each([
  ['Normal', 'nonfoil', null], ['Etched', 'etched', null], ['Foil', 'foil', null], ['Rainbow Foil', 'foil', null], ['Step and Compleat Foil', 'foil', null], ['Galaxy', null, 'Galaxy'],
])('Dragon Shield Magic print %s is %s with hint %s', async (raw, variant, hint) => {
  const d = await setup();
  const result = await importCsv(d.a, bytes(csvFile(DRAGONSHIELD_HEADERS.tcgplayer, [{ ...dragonRow, Printing: raw }], DRAGONSHIELD_PREAMBLE)), { gameId: 'magic' });
  expect(result.hints).toMatchObject({ variant: hint ? 1 : 0 });
  expect(rowsOf(d).map(r => [r.variant, r.variantHint])).toEqual([[variant, hint]]);
});

test('without a mapping in the module the print stays a hint: Dragon Shield Pokémon, Collectr prints Pokémon does not lead', async () => {
  const d = await setup();
  await importCsv(d.a, bytes(csvFile(DRAGONSHIELD_HEADERS.tcgplayer, [{ ...dragonRow, Language: 'English', Printing: 'Normal' }], DRAGONSHIELD_PREAMBLE)), { gameId: 'pokemon' });
  const result = await importCsv(d.a, bytes(csvFile(COLLECTR_HEADER, [
    { ...collectrRow, Variance: 'Normal' }, { ...collectrRow, Variance: 'Holofoil' }, { ...collectrRow, Variance: 'Reverse Holofoil' }, { ...collectrRow, Variance: '1st Edition Holofoil' },
    { ...collectrRow, 'Product Name': 'Synthetic Box', 'Card Number': '', Variance: 'Normal' }])));
  expect(result.hints).toMatchObject({ variant: 1 });
  expect(rowsOf(d).map(r => [r.kind, r.variant, r.variantHint])).toEqual([
    ['card', null, 'Normal'], ['card', 'normal', null], ['card', 'holo', null], ['card', 'reverse', null], ['card', null, '1st Edition Holofoil'], ['sealed', null, null]]);
});

test('an invented game with imports maps its own categories and prints; the demo game matches Dragon Shield over set and number', async () => {
  const d = await setup();
  await importCsv(d.a, bytes(csvFile(COLLECTR_HEADER, [{ ...collectrRow, Category: 'Demo', Variance: 'Reverse Holofoil' }])));
  await importCsv(d.a, bytes(csvFile(DRAGONSHIELD_HEADERS.tcgplayer, [{ ...dragonRow, 'Set Code': d.set.code, 'Card Number': d.item.number!, Language: 'English', Printing: 'Holo' }], DRAGONSHIELD_PREAMBLE)), { gameId: 'demo-game' });
  expect(rowsOf(d).map(r => [r.gameId, r.variant, r.variantHint, r.itemId])).toEqual([['demo-game', 'reverse', null, null], ['demo-game', null, 'Holo', d.item.id]]);
});

// Gegenlesen PR #127: Werte wie `constructor` oder `__proto__` treffen nie eine geerbte Eigenschaft der Tabellen; nur die eine Zeile ist ein Fehler.
test.each(['constructor', '__proto__', 'toString'])('a %s in language or condition is a row error, the other rows stay', async value => {
  const d = await setup();
  const manabox = await importCsv(d.a, bytes(csvFile(MANABOX_HEADERS[15], [{ ...manaboxRow, Language: value }, { ...manaboxRow, Condition: value }, manaboxRow])), { dryRun: true });
  expect(manabox).toMatchObject({ counts: { new: 1, errors: 2 }, errors: [{ line: 2, field: 'language', code: 'INVALID_LANGUAGE' }, { line: 3, field: 'condition', code: 'CSV_INVALID_CONDITION' }] });
  const dragon = await importCsv(d.a, bytes(csvFile(DRAGONSHIELD_HEADERS.tcgplayer, [{ ...dragonRow, Language: value }, { ...dragonRow, Condition: value }, dragonRow], DRAGONSHIELD_PREAMBLE)), { gameId: 'magic', dryRun: true });
  expect(dragon).toMatchObject({ counts: { new: 1, errors: 2 }, errors: [{ line: 3, field: 'language', code: 'INVALID_LANGUAGE' }, { line: 4, field: 'condition', code: 'CSV_INVALID_CONDITION' }] });
});

// Gegenlesen PR #127: Ohne übernommenen Kaufpreis zählt die Kontowährung nicht zur Kennung; nach einem Wechsel bleibt dieselbe Datei bekannt.
test('a foreign file stays imported after the account currency changes', async () => {
  const d = await setup();
  const files = [csvFile(DRAGONSHIELD_HEADERS.tcgplayer, [dragonRow], DRAGONSHIELD_PREAMBLE), csvFile(COLLECTR_HEADER, [collectrRow]),
    csvFile(MANABOX_HEADERS[15], [{ ...manaboxRow, 'Purchase price': '', 'Purchase price currency': '' }])];
  for (const file of files) expect((await importCsv(d.a, bytes(file), { gameId: 'magic' })).counts).toMatchObject({ new: 1 });
  await setSourceEnabled(d.a, 'tcgcsv', true);
  d.db.insert(accountCurrency).values({ userId: 'a', currencies: ['USD'] }).run();
  expect(mainCurrency(d.a)).toBe('USD');
  for (const file of files) expect((await importCsv(d.a, bytes(file), { gameId: 'magic', dryRun: true })).counts).toMatchObject({ new: 0, alreadyImported: 1 });
  // Mit übernommenem Preis zählt dessen Währung wie bisher.
  const priced = csvFile(MANABOX_HEADERS[15], [manaboxRow]);
  await importCsv(d.a, bytes(priced));
  expect((await importCsv(d.a, bytes(priced), { dryRun: true })).counts).toMatchObject({ new: 0, alreadyImported: 1 });
});
