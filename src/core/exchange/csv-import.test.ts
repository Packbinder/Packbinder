import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { addEntry } from '../collection/commands';
import { assignPending, discardPending } from '../collection/pending';
import { sellEntry } from '../collection/sale';
import { catalogGame, catalogSourceKey } from '../db/schema/catalog';
import { collectionEntry, importPending, orderImportKey } from '../db/schema/collection';
import { exportCsv } from './csv';
import { exportCollection } from './export';
import { importCsv, CSV_MAX_LINES, PENDING_MAX } from './csv-import';
import { restoreCollection } from './restore';
const tmp = useTmpDir(); const cleanup = useCleanup();
const now = new Date('2026-10-22T12:00:00Z');
beforeEach(() => { vi.useFakeTimers({ now, toFake: ['Date'] }); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

// Spec CSV §1: Jede Zeile landet in „Zu klären“ und wird dort bestätigt. Alle Namen, Preise und Daten sind erfunden.
const setup = () => collectionDb(tmp(), cleanup);
type Ctx = Parameters<typeof importCsv>[0];
const preview = (ctx: Ctx, text: string, gameId?: string) => importCsv(ctx, new TextEncoder().encode(text), { gameId, dryRun: true });
const take = (ctx: Ctx, text: string, opts: { gameId?: string; asNew?: boolean } = {}) => importCsv(ctx, new TextEncoder().encode(text), opts);
type D = Awaited<ReturnType<typeof setup>>;
const rowsOf = (d: D, user = 'a') => d.db.select().from(importPending).where(eq(importPending.userId, user)).all();
const failure = async (run: Promise<unknown>) => run.then(() => null, (e: { body?: { code?: string } }) => e.body?.code);
const HEAD = 'Name;Menge;Spiel';

test('a row lands in the list with reason, data and defaults: card, main currency, no date', async () => {
  const d = await setup();
  const result = await take(d.a, `Erfundene Karte;2;demo-game;\n`.replace(/^/, `${HEAD};Set\n`));
  expect(result).toMatchObject({ status: 'imported', counts: { rows: 1, new: 1, likelyDuplicate: 0, alreadyImported: 0, matched: 0, skippedStatus: 0, errors: 0 }, errors: [] });
  expect(rowsOf(d)).toMatchObject([{ reason: 'csv', kind: 'card', gameId: 'demo-game', name: 'Erfundene Karte', quantity: 2, purchaseMinor: null, purchaseCurrency: 'EUR', purchaseDate: null, status: 'active', statusAt: null, itemId: null, note: '' }]);
  expect(d.db.select().from(orderImportKey).where(eq(orderImportKey.userId, 'a')).all().map(k => k.key)).toEqual([expect.stringMatching(/^csv:[0-9a-f]{64}$/)]);
});

test('the preview counts and changes nothing', async () => {
  const d = await setup();
  const before = ['import_pending', 'order_import_key'].map(t => d.db.$client.prepare(`SELECT * FROM "${t}"`).all());
  const result = await preview(d.a, `${HEAD}\nA;1;demo-game\nB;x;demo-game\n`);
  expect(result).toMatchObject({ status: 'preview', counts: { rows: 2, new: 1, errors: 1 } });
  expect(['import_pending', 'order_import_key'].map(t => d.db.$client.prepare(`SELECT * FROM "${t}"`).all())).toEqual(before);
});

test('the form game applies to rows without a game; a row game wins; without any it is a row error', async () => {
  const d = await setup();
  expect((await preview(d.a, 'Name;Menge\nA;1\n')).errors).toEqual([{ line: 2, field: 'game', code: 'UNKNOWN_GAME' }]);
  await take(d.a, 'Name;Menge\nA;1\n', { gameId: 'demo-game' });
  expect(rowsOf(d).map(r => r.gameId)).toEqual(['demo-game']);
  expect((await preview(d.a, `${HEAD}\nB;1;unknown-game\n`, 'demo-game')).errors).toEqual([{ line: 2, field: 'game', code: 'UNKNOWN_GAME' }]);
  await expect(preview(d.a, 'Name;Menge\nA;1\n', 'unknown-game')).rejects.toThrow('UNKNOWN_GAME');
});

test.each([
  ['12,50', 1250], ['12.50', 1250], ['12,5', 1250], ['12', 1200], ['0', 0], ['0,99', 99],
])('price %s is %i minor', async (price, minor) => {
  const d = await setup();
  await take(d.a, `${HEAD};Kaufpreis\nA;1;demo-game;${price}\n`);
  expect(rowsOf(d)[0].purchaseMinor).toBe(minor);
});

test.each(['1.234,5', '1,234', '1.234', '1,234,567', '12,345', '-1', 'abc', '100000,01'])('unclear price %s is a row error', async price => {
  const d = await setup();
  expect((await preview(d.a, `${HEAD};Kaufpreis\nA;1;demo-game;"${price}"\n`)).errors).toEqual([{ line: 2, field: 'price', code: 'INVALID_PRICE' }]);
});

test('the minor column wins over the decimal one and is checked itself', async () => {
  const d = await setup();
  const text = `${HEAD};Kaufpreis;Kaufpreis (Minor je Stück)\nA;1;demo-game;12,50;700\nB;1;demo-game;12,50;\n`;
  await take(d.a, text);
  expect(rowsOf(d).map(r => [r.name, r.purchaseMinor])).toEqual([['A', 700], ['B', 1250]]);
  expect((await preview(d.a, `${HEAD};Kaufpreis (Minor je Stück)\nC;1;demo-game;1,5\n`)).errors).toEqual([{ line: 2, field: 'price', code: 'INVALID_PRICE' }]);
});

test('row errors name line and field, do not block the others, and carry no content', async () => {
  const d = await setup();
  const text = `Name;Menge;Spiel;Art;Währung;Kaufdatum;Status\n`
    + `Gut;1;demo-game;card;EUR;2026-10-01;active\n`
    + `;1;demo-game;;;;\n`
    + `GeheimName;0;demo-game;;;;\n`
    + `GeheimName;1;demo-game;Münze;;;\n`
    + `GeheimName;1;demo-game;;XXX;;\n`
    + `GeheimName;1;demo-game;;;01.02.2026;\n`
    + `GeheimName;1;demo-game;;;2099-01-01;\n`
    + `GeheimName;1;demo-game;;;;weg\n`;
  const result = await take(d.a, text);
  expect(result.counts).toMatchObject({ rows: 8, new: 1, errors: 7 });
  expect(result.errors).toEqual([
    { line: 3, field: 'name', code: 'INVALID_NAME' }, { line: 4, field: 'quantity', code: 'INVALID_QUANTITY' }, { line: 5, field: 'kind', code: 'CSV_INVALID_KIND' },
    { line: 6, field: 'currency', code: 'INVALID_CURRENCY' }, { line: 7, field: 'date', code: 'INVALID_DATE' }, { line: 8, field: 'date', code: 'INVALID_DATE' }, { line: 9, field: 'status', code: 'CSV_INVALID_STATUS' },
  ]);
  expect(JSON.stringify(result.errors)).not.toContain('GeheimName');
  expect(rowsOf(d).map(r => r.name)).toEqual(['Gut']);
});

// Spec Fremd-Import §2 und Abnahme 3: Präambel und UTF-16 lesen sich wie jede Datei; die Zeilennummern zählen die Präambel mit.
test('a sep preamble and UTF-16 keep the line numbers of the file; the own format is otherwise unchanged', async () => {
  const d = await setup();
  const text = 'sep=;\r\nName;Menge;Spiel\r\nA;1;demo-game\r\nB;x;demo-game\r\n';
  const utf16 = new Uint8Array(Buffer.from(`\uFEFF${text}`, 'utf16le'));
  for (const body of [new TextEncoder().encode(text), utf16, new Uint8Array(Buffer.from(text, 'utf16le'))]) {
    const result = await importCsv(d.a, body, { dryRun: true });
    expect(result).toMatchObject({ counts: { rows: 2, new: 1, errors: 1 }, errors: [{ line: 4, field: 'quantity', code: 'INVALID_QUANTITY' }] });
  }
  await importCsv(d.a, utf16);
  expect(rowsOf(d).map(r => r.name)).toEqual(['A']);
  expect((await preview(d.a, 'Name;Menge;Spiel\nA;1;demo-game\n')).counts).toMatchObject({ new: 0, alreadyImported: 1 });
});

test('a row with more cells than the header is a row error; a shorter one is fine', async () => {
  const d = await setup();
  const result = await preview(d.a, `${HEAD}\nA;1;demo-game;zuviel\nB;1\n`, 'demo-game');
  expect(result.errors).toEqual([{ line: 2, field: 'columns', code: 'CSV_TOO_MANY_CELLS' }]);
  expect(result.counts.new).toBe(1);
});

test('all rows invalid: the preview shows them, taking them is refused without a change', async () => {
  const d = await setup();
  const text = `${HEAD}\n;1;demo-game\nB;x;demo-game\n`;
  expect((await preview(d.a, text)).counts).toMatchObject({ new: 0, errors: 2 });
  expect(await failure(take(d.a, text))).toBe('CSV_NO_VALID_ROWS');
  expect(rowsOf(d)).toEqual([]);
  expect(await failure(take(d.a, `${HEAD}\n`))).toBe('CSV_NO_VALID_ROWS');
});

test('file errors: no header columns, an open quote, broken text encoding and too many lines', async () => {
  const d = await setup();
  expect(await failure(preview(d.a, 'Name;Spiel\nA;demo-game\n'))).toBe('CSV_MISSING_COLUMN');
  expect(await failure(preview(d.a, 'Spiel;Menge\ndemo-game;1\n'))).toBe('CSV_MISSING_COLUMN');
  expect(await failure(preview(d.a, ''))).toBe('CSV_MISSING_COLUMN');
  expect(await failure(preview(d.a, `${HEAD}\n"A;1;demo-game\n`))).toBe('CSV_INVALID');
  expect(await failure(importCsv(d.a, new Uint8Array([0x4e, 0x61, 0x6d, 0x65, 0xff, 0x0a]), { dryRun: true }))).toBe('CSV_INVALID');
  const lines = Array.from({ length: CSV_MAX_LINES + 1 }, (_, n) => `A${n};1;demo-game`).join('\n');
  expect(await failure(preview(d.a, `${HEAD}\n${lines}\n`))).toBe('CSV_TOO_MANY_LINES');
});

test('column names work in German and English, in any case; unknown and sale columns are named and ignored', async () => {
  const d = await setup();
  const result = await take(d.a, 'NAME,quantity,Game,Kind,Variant,LANGUAGE,Condition,Purchase Price,Currency,Purchase Date,Note,Status,Lieblingsfarbe,Ordner,Plattform,Verkaufspreis (Minor je Stück)\n'
    + 'Erfundene Box,3,demo-game,sealed,,EN,sealed,"9,99",USD,2026-10-01,Notiz,,blau,Binder,Synthetic,100\n');
  expect(result.ignoredColumns).toEqual(['Lieblingsfarbe', 'Ordner']);
  expect(result.saleColumns).toEqual(['Plattform', 'Verkaufspreis (Minor je Stück)']);
  expect(rowsOf(d)).toMatchObject([{ kind: 'sealed', name: 'Erfundene Box', quantity: 3, language: 'en', condition: 'sealed', purchaseMinor: 999, purchaseCurrency: 'USD', purchaseDate: '2026-10-01', note: 'Notiz', folderId: null }]);
});

test('status: empty and active import as active, ordered as ordered; opened and sold are counted and skipped', async () => {
  const d = await setup();
  const result = await take(d.a, `${HEAD};Status;Kaufdatum;Statusdatum\n`
    + 'Leer;1;demo-game;;;\nAktiv;1;demo-game;active;;\nMitDatum;1;demo-game;ordered;2026-10-10;\nOhneDatum;1;demo-game;ordered;;\nStatusdatum;1;demo-game;ordered;;2026-10-11\nOffen;1;demo-game;opened;;\nWeg;1;demo-game;sold;;\n');
  expect(result.counts).toMatchObject({ rows: 7, new: 5, skippedStatus: 2, errors: 0 });
  expect(rowsOf(d).map(r => [r.name, r.status, r.statusAt])).toEqual([['Leer', 'active', null], ['Aktiv', 'active', null], ['MitDatum', 'ordered', '2026-10-10'], ['OhneDatum', 'ordered', '2026-10-22'], ['Statusdatum', 'ordered', '2026-10-11']]);
});

test('matching: a unique source id fills the item; set code and number too, in any case; a name alone never', async () => {
  const d = await setup();
  d.db.insert(catalogSourceKey).values({ itemId: 'sealed-item', source: 'cardmarket', externalId: '4711' }).run();
  const result = await take(d.a, 'Art;Name;Menge;Spiel;Set;Nummer;Cardmarket-ID\n'
    + 'sealed;Irgendwas;1;demo-game;;;4711\n'
    + `card;Irgendwas;1;demo-game;${d.set.code.toLowerCase()};${d.item.number};\n`
    + `card;${d.item.nameEn};1;demo-game;;;\n`
    + `card;Set-Name statt Code;1;demo-game;Erfundenes Set;${d.item.number};\n`
    + `card;Andere Nummer;1;demo-game;${d.set.code};999;\n`
    + 'sealed;Falsche Art;1;demo-game;;;999999\n');
  expect(result.counts).toMatchObject({ new: 6, matched: 2 });
  expect(rowsOf(d).map(r => [r.name, r.itemId, r.setName])).toEqual([
    ['Irgendwas', 'sealed-item', null], ['Irgendwas', d.item.id, d.set.code.toLowerCase()], [d.item.nameEn, null, null], ['Set-Name statt Code', null, 'Erfundenes Set'], ['Andere Nummer', null, d.set.code], ['Falsche Art', null, null],
  ]);
});

test('a likely duplicate is imported with its own reason and a note; ordered entries count', async () => {
  const d = await setup();
  const made = await addEntry(d.a, { ...d.input, purchaseMinor: 350, purchaseDate: '2026-10-20' }, { ordered: true }); if (!('entry' in made)) throw new Error('made');
  const result = await take(d.a, `Art;Name;Menge;Spiel;Set;Nummer;Kaufpreis;Kaufdatum\ncard;X;1;demo-game;${d.set.code};${d.item.number};3,50;\ncard;Anderes;1;demo-game;;;;\n`);
  expect(result.counts).toMatchObject({ new: 2, likelyDuplicate: 1 });
  const [row, other] = rowsOf(d);
  expect(row.reason).toBe('csv-likely-duplicate');
  expect(row.note).toContain('Schon im Bestand: 1× am 20.10.2026 zu 3,50 € (bestellt)');
  expect(other.reason).toBe('csv');
});

test('uploading twice brings no new rows, even after discarding; only rows that were new count', async () => {
  const d = await setup();
  const text = `${HEAD}\nA;1;demo-game\nB;1;demo-game\n`;
  await take(d.a, text);
  await discardPending(d.a, rowsOf(d)[0].id);
  expect((await preview(d.a, text)).counts).toMatchObject({ new: 0, alreadyImported: 2 });
  const again = await take(d.a, text);
  expect(again.counts).toMatchObject({ new: 0, alreadyImported: 2, errors: 0 });
  expect(rowsOf(d)).toHaveLength(1);
  expect((await take(d.a, `${HEAD}\nA;1;demo-game\nC;1;demo-game\n`)).counts).toMatchObject({ new: 1, alreadyImported: 1 });
});

test('equal rows in one file are separate purchases; normalized columns make the same key', async () => {
  const d = await setup();
  expect((await take(d.a, `${HEAD}\nA;1;demo-game\nA;1;demo-game\n`)).counts.new).toBe(2);
  expect((await preview(d.a, `${HEAD}\n a ;1;demo-game\nA;1;demo-game\nA;1;demo-game\n`)).counts).toMatchObject({ new: 1, alreadyImported: 2 });
});

test('"as new" takes equal rows again; the same file stays unknown to the next upload only by its own key', async () => {
  const d = await setup();
  const text = `${HEAD}\nA;1;demo-game\n`;
  await take(d.a, text);
  const result = await take(d.a, text, { asNew: true });
  expect(result.counts).toMatchObject({ new: 1, alreadyImported: 0 });
  expect(rowsOf(d)).toHaveLength(2);
  expect((await preview(d.a, text)).counts).toMatchObject({ new: 0, alreadyImported: 1 });
});

test('the list has an upper limit, checked before writing', async () => {
  const d = await setup();
  const insert = d.db.$client.prepare("INSERT INTO import_pending (id, user_id, reason, kind, name, quantity, created_at) VALUES (?, 'a', 'csv', 'card', 'x', 1, 'now')");
  d.db.$client.transaction(() => { for (let n = 0; n < PENDING_MAX; n++) insert.run(`p${n}`); })();
  expect(await failure(take(d.a, `${HEAD}\nA;1;demo-game\n`))).toBe('PENDING_FULL');
  expect(await failure(preview(d.a, `${HEAD}\nA;1;demo-game\n`))).toBe('PENDING_FULL');
  expect(rowsOf(d)).toHaveLength(PENDING_MAX);
  // Schon importierte Zeilen brauchen keinen Platz.
  expect((await take(d.b, `${HEAD}\nA;1;demo-game\n`)).counts.new).toBe(1);
});

test('another account sees nothing and has its own keys', async () => {
  const d = await setup();
  const text = `${HEAD}\nA;1;demo-game\n`;
  await take(d.a, text);
  expect(rowsOf(d, 'b')).toEqual([]);
  expect((await preview(d.b, text)).counts).toMatchObject({ new: 1, alreadyImported: 0 });
});

test('round trip: the own export is recognized; active and ordered rows arrive, opened and sold are skipped', async () => {
  const d = await setup();
  const add = async (input: Parameters<typeof addEntry>[1], opts = {}) => { const r = await addEntry(d.a, input, opts); if (!('entry' in r)) throw new Error('dup'); return r.entry; };
  await add({ ...d.input, quantity: 2, purchaseMinor: 250, purchaseDate: '2026-10-01', note: '=Formel; mit "Zeichen"' });
  await add({ ...d.input, condition: 'GD', quantity: 1 }, { ordered: true });
  const sold = await add({ ...d.input, condition: 'LP', quantity: 1, purchaseMinor: 100 });
  await sellEntry(d.a, sold.id, 1, { date: '2026-10-20', priceMinor: 400, currency: 'EUR', platform: 'Synthetic' });
  const result = await take(d.b, await exportCsv(d.a));
  expect(result.counts).toMatchObject({ rows: 3, new: 2, skippedStatus: 1, matched: 2, errors: 0 });
  expect(result.ignoredColumns).toEqual(['Ordner']);
  expect(result.saleColumns).toEqual(['Verkaufspreis (Minor je Stück)', 'Verkaufswährung', 'Gebühren (Minor)', 'Plattform']);
  expect(rowsOf(d, 'b').map(r => [r.itemId, r.variant, r.language, r.condition, r.quantity, r.purchaseMinor, r.purchaseDate, r.status, r.note])).toEqual([
    [d.item.id, 'plain', 'en', 'NM', 2, 250, '2026-10-01', 'active', '=Formel; mit "Zeichen"'],
    [d.item.id, 'plain', 'en', 'GD', 1, null, null, 'ordered', ''],
  ]);
});

// Security-Check Durchgang 3: Der Formelschutz im Export ist umkehrbar; der eigene Import liefert genau die Notiz zurück, auch an der Längengrenze und
// mit selbst geschriebenem '.
test('round trip: notes come back exactly, including protected separators, own apostrophes and the 500-character limit', async () => {
  const d = await setup();
  const notes = ['x,=1'.repeat(125), "'=1", "''", "x,'=1", "'", "a'b", "x,''", '\t=1+1', '\r=1+1', 'a\n-b', '"=q', "x,\"'=1"];
  for (const [i, note] of notes.entries()) await addEntry(d.a, { ...d.input, note, quantity: 1, purchaseMinor: 100 + i });
  const result = await take(d.b, await exportCsv(d.a));
  expect(result.errors).toEqual([]);
  expect(rowsOf(d, 'b').map(r => r.note).sort()).toEqual([...notes].sort());
});

test('export and restore keep the new reasons and keys; a restored account does not import the file again', async () => {
  const d = await setup();
  const text = `${HEAD};Status\nA;1;demo-game;\nB;1;demo-game;ordered\n`;
  await take(d.a, text);
  await restoreCollection(d.b, JSON.stringify(await exportCollection(d.a)));
  expect(rowsOf(d, 'b').map(r => [r.reason, r.name, r.status])).toEqual([['csv', 'A', 'active'], ['csv', 'B', 'ordered']]);
  expect((await preview(d.b, text)).counts).toMatchObject({ new: 0, alreadyImported: 2 });
});

// Gegenlesen #81: Die Sprache kommt in der Schreibung des Manifests in die Liste, sonst fällt der Dialog still auf die erste Sprache zurück.
test('a language resolves to the spelling of the manifest in any case; an unknown one stays lower case', async () => {
  const d = await setup();
  d.db.insert(catalogGame).values({ id: 'pokemon', kind: 'full', enabled: true, updatedAt: 'now' }).onConflictDoUpdate({ target: catalogGame.id, set: { enabled: true } }).run();
  await take(d.a, 'Name;Menge;Spiel;Sprache\nA;1;pokemon;ZH-hant\nB;1;pokemon;zh-hans\nC;1;pokemon;DE\nD;1;pokemon;Klingonisch\n');
  expect(rowsOf(d).map(r => r.language)).toEqual(['zh-Hant', 'zh-Hans', 'de', 'klingonisch']);
  // Dieselbe Zeile in anderer Schreibung ist dieselbe Kennung.
  expect((await preview(d.a, 'Name;Menge;Spiel;Sprache\nA;1;pokemon;zh-Hant\n')).counts).toMatchObject({ new: 0, alreadyImported: 1 });
});

// Spec Grading §4: Grading, Note und Zertifikat im Rundlauf. `Note` ist auf Deutsch die Grading-Note, auf Englisch die Notiz.
test('grade columns work in German and English; a company is recognized in any case', async () => {
  const d = await setup();
  await take(d.a, 'Name;Menge;Spiel;Notiz;Grading;Note;Zertifikat\nA;1;demo-game;Binder;psa;10;c-1\n');
  await take(d.a, 'Name;Quantity;Game;Note;Grading;Grade;Certificate\nB;1;demo-game;Binder;BGS;9.5;c-2\n');
  await take(d.a, 'Name;Menge;Spiel;Grading;Note\nC;1;demo-game;other;Black Label\n');
  expect(rowsOf(d).map(r => [r.name, r.note, r.gradeCompany, r.gradeLabel, r.gradeCert]).sort()).toEqual([
    ['A', 'Binder', 'PSA', '10', 'c-1'], ['B', 'Binder', 'BGS', '9.5', 'c-2'], ['C', '', 'other', 'Black Label', null]]);
});

test('without a grading column, “Note” stays the note, and an empty grade means raw', async () => {
  const d = await setup();
  const result = await take(d.a, 'Name;Menge;Spiel;Note\nA;1;demo-game;Binder\n');
  expect(result.ignoredColumns).toEqual([]);
  await take(d.a, 'Name;Menge;Spiel;Grading;Note;Zertifikat\nB;1;demo-game;;;\n');
  expect(rowsOf(d).map(r => [r.name, r.note, r.gradeCompany, r.gradeLabel, r.gradeCert]).sort()).toEqual([['A', 'Binder', null, null, null], ['B', '', null, null, null]]);
});

// Eine Datei aus einer anderen App nennt `Grade` oder `Certificate` oft anders gemeint: Ohne `Grading` bleiben sie ignorierte Spalten.
test.each([
  ['Grade', 'Ungraded'], ['Grade', 'NM'], ['Certificate', 'c-1'], ['Zertifikat', 'c-1'],
])('a foreign file with %s = %s and no grading column arrives raw', async (column, value) => {
  const d = await setup();
  const result = await take(d.a, `Name;Menge;Spiel;${column}\nA;1;demo-game;${value}\n`);
  expect(result).toMatchObject({ counts: { new: 1, errors: 0 }, errors: [], ignoredColumns: [column] });
  expect(rowsOf(d).map(r => [r.gradeCompany, r.gradeLabel, r.gradeCert])).toEqual([[null, null, null]]);
});

test.each([
  ['an unknown company', 'Art;Name;Menge;Spiel;Grading;Note\ncard;A;1;demo-game;XYZ;10\n', 'INVALID_GRADE_COMPANY'],
  ['a company without a grade', 'Art;Name;Menge;Spiel;Grading;Grade\ncard;A;1;demo-game;PSA;\n', 'INVALID_GRADE'],
  ['a grade without a company', 'Art;Name;Menge;Spiel;Grading;Note\ncard;A;1;demo-game;;10\n', 'INVALID_GRADE'],
  ['a certificate without a company', 'Art;Name;Menge;Spiel;Grading;Zertifikat\ncard;A;1;demo-game;;c-1\n', 'INVALID_GRADE'],
  ['a grade that is too long', `Art;Name;Menge;Spiel;Grading;Note\ncard;A;1;demo-game;PSA;${'x'.repeat(13)}\n`, 'INVALID_GRADE_LABEL'],
  ['a certificate that is too long', `Art;Name;Menge;Spiel;Grading;Note;Zertifikat\ncard;A;1;demo-game;PSA;10;${'x'.repeat(31)}\n`, 'INVALID_GRADE_CERT'],
  ['a graded sealed row', 'Art;Name;Menge;Spiel;Grading;Note\nsealed;A;1;demo-game;PSA;10\n', 'NOT_GRADABLE'],
])('%s is a row error', async (_name, text, code) => {
  const d = await setup();
  expect((await preview(d.a, text)).errors).toEqual([{ line: 2, field: 'grading', code }]);
});

test('the key of a raw row stays as it was; a graded purchase of the same card is not skipped', async () => {
  const d = await setup();
  await take(d.a, `${HEAD}\nA;1;demo-game\n`);
  // Fester Wert aus dem Stand vor Grading: Sonst käme jede schon importierte Rohkarte beim nächsten Hochladen doppelt.
  expect(d.db.select().from(orderImportKey).where(eq(orderImportKey.userId, 'a')).all().map(k => k.key)).toEqual(['csv:9f02dda08041122e62e484a3074ef14a7409de323cd72cb04a1ecef5906410d4']);
  expect((await take(d.a, `${HEAD}\nA;1;demo-game\n`)).counts).toMatchObject({ new: 0, alreadyImported: 1 });
  const graded = `${HEAD};Grading;Grade\nA;1;demo-game;PSA;10\n`;
  expect((await take(d.a, graded)).counts).toMatchObject({ new: 1, alreadyImported: 0 });
  expect((await take(d.a, graded)).counts).toMatchObject({ new: 0, alreadyImported: 1 });
  expect((await take(d.a, `${HEAD};Grading;Grade\nA;1;demo-game;PSA;9\n`)).counts).toMatchObject({ new: 1, alreadyImported: 0 });
  // Eine leere Spalte ändert die Kennung einer Rohkarte nicht.
  expect((await take(d.a, `${HEAD};Grading;Grade\nA;1;demo-game;;\n`)).counts).toMatchObject({ new: 0, alreadyImported: 1 });
});

test('round trip: export, import, assign; the graded card arrives as its own stack next to the raw one', async () => {
  const d = await setup();
  await addEntry(d.a, { ...d.input, purchaseMinor: 100 });
  await addEntry(d.a, { ...d.input, purchaseMinor: 100, gradeCompany: 'PSA', gradeLabel: '+10', gradeCert: 'c-1' });
  const csv = await exportCsv(d.a);
  const [head, , graded] = csv.replace('﻿', '').split('\r\n');
  expect(head.endsWith(';Grading;Note;Zertifikat')).toBe(true);
  expect(graded.endsWith(";PSA;'+10;c-1")).toBe(true);
  // Konto b kennt dieselbe Karte: gleiche Rohkarte vorab im Bestand, dann die Datei in die Liste und zuordnen.
  await addEntry(d.b, { ...d.input, purchaseMinor: 100 });
  expect((await take(d.b, csv)).ignoredColumns).toEqual(['Ordner']);
  const rows = rowsOf(d, 'b');
  expect(rows.map(r => [r.gradeCompany, r.gradeLabel, r.gradeCert]).sort()).toEqual([[null, null, null], ['PSA', '+10', 'c-1']]);
  for (const row of rows) await assignPending(d.b, row.id, { itemId: d.input.itemId });
  // Die Hinweis-Notiz „wahrscheinlich schon eingetragen“ trennt die Rohkarte hier vom vorhandenen Posten; die gegradete bleibt in jedem Fall für sich.
  expect(d.db.select().from(collectionEntry).where(eq(collectionEntry.userId, 'b')).all().map(r => [r.quantity, r.gradeCompany, r.gradeLabel, r.gradeCert]).sort()).toEqual([[1, null, null, null], [1, null, null, null], [1, 'PSA', '+10', 'c-1']]);
});

test('assigning merges a raw row with the raw stack, a graded row never', async () => {
  const d = await setup();
  await addEntry(d.a, { ...d.input, purchaseMinor: 100 });
  await take(d.a, `${HEAD};Kaufpreis\nA;1;demo-game;1\n`);
  await take(d.a, `${HEAD};Kaufpreis;Grading;Note\nB;1;demo-game;1;PSA;10\n`);
  for (const row of rowsOf(d)) await assignPending(d.a, row.id, { itemId: d.input.itemId, language: 'en', variant: 'plain', condition: 'NM' });
  expect(d.db.select().from(collectionEntry).where(eq(collectionEntry.userId, 'a')).all().map(r => [r.quantity, r.gradeCompany, r.gradeLabel]).sort()).toEqual([[1, 'PSA', '10'], [2, null, null]]);
});

test('a graded row cannot be assigned to a sealed product', async () => {
  const d = await setup();
  await take(d.a, `${HEAD};Grading;Note\nA;1;demo-game;PSA;10\n`);
  expect(await failure(assignPending(d.a, rowsOf(d)[0].id, { itemId: 'sealed-item', language: 'en', condition: 'sealed', variant: null }))).toBe('NOT_GRADABLE');
  expect(rowsOf(d)).toHaveLength(1);
});

// Gegenlesen #83: Zwei Bestellungen, die sich nur im Statusdatum unterscheiden, sind zwei Bestellungen. Ein ausdrücklich geliefertes Datum gehört in die Kennung; vorhandene Kennungen gelten weiter.
const orderedFile = (day: string | null) => new TextEncoder().encode(day === null ? 'Name;Menge;Spiel;Status\nSynthetic;1;demo-game;ordered\n' : `Name;Menge;Spiel;Status;Statusdatum\nSynthetic;1;demo-game;ordered;${day}\n`);
test('an explicit status date tells two orders apart; the same date stays imported', async () => {
  const d = await collectionDb(tmp(), cleanup);
  expect((await importCsv(d.a, orderedFile('2026-10-01'))).counts).toMatchObject({ new: 1, alreadyImported: 0 });
  expect((await importCsv(d.a, orderedFile('2026-10-02'))).counts).toMatchObject({ new: 1, alreadyImported: 0 });
  expect((await importCsv(d.a, orderedFile('2026-10-01'))).counts).toMatchObject({ new: 0, alreadyImported: 1 });
  expect((await importCsv(d.a, orderedFile('2026-10-02'))).counts).toMatchObject({ new: 0, alreadyImported: 1 });
  expect(d.db.select().from(importPending).where(eq(importPending.userId, 'a')).all().map(r => r.statusAt).sort()).toEqual(['2026-10-01', '2026-10-02']);
});
test('two lines differing only in the date are both new, and again known on the second upload', async () => {
  const d = await collectionDb(tmp(), cleanup);
  const file = new TextEncoder().encode('Name;Menge;Spiel;Status;Statusdatum\nSynthetic;1;demo-game;ordered;2026-10-01\nSynthetic;1;demo-game;ordered;2026-10-02\n');
  expect((await importCsv(d.a, file)).counts).toMatchObject({ new: 2, alreadyImported: 0 });
  expect((await importCsv(d.a, file)).counts).toMatchObject({ new: 0, alreadyImported: 2 });
});
test('without a date the derived today does not change the key', async () => {
  const d = await collectionDb(tmp(), cleanup);
  expect((await importCsv(d.a, orderedFile(null))).counts).toMatchObject({ new: 1 });
  vi.setSystemTime(new Date('2026-10-25T12:00:00Z'));
  expect((await importCsv(d.a, orderedFile(null))).counts).toMatchObject({ new: 0, alreadyImported: 1 });
});
test('a key written before the date counted stays valid: the old file is still recognized', async () => {
  const d = await collectionDb(tmp(), cleanup);
  // Kennung aus dem Stand davor: dieselbe Zeile ohne Datum in der Kennung. Eine Datei ohne Statusdatum legt genau diese Kennung an.
  await importCsv(d.a, orderedFile(null));
  const before = d.db.select().from(orderImportKey).where(eq(orderImportKey.userId, 'a')).all();
  expect((await importCsv(d.a, orderedFile('2026-10-01'))).counts).toMatchObject({ new: 0, alreadyImported: 1 });
  expect(d.db.select().from(orderImportKey).where(eq(orderImportKey.userId, 'a')).all()).toEqual(before);
});

// Nachprüfung #83: Datierte Zeilen zählten in der Laufnummer der undatierten mit; umsortiert legte eine gemischte Datei eine Bestellung erneut an.
const mixed = (days: (string | null)[]) => new TextEncoder().encode('Name;Menge;Spiel;Status;Statusdatum\n' + days.map(day => `Synthetic;1;demo-game;ordered;${day ?? ''}\n`).join(''));
test('a mixed file with and without date stays imported when reordered, and its undated line alone too', async () => {
  const d = await collectionDb(tmp(), cleanup);
  expect((await importCsv(d.a, mixed(['2026-10-01', null]))).counts).toMatchObject({ new: 2, alreadyImported: 0 });
  expect((await importCsv(d.a, mixed([null, '2026-10-01']))).counts).toMatchObject({ new: 0, alreadyImported: 2 });
  expect((await importCsv(d.a, mixed([null]))).counts).toMatchObject({ new: 0, alreadyImported: 1 });
  expect((await importCsv(d.a, mixed(['2026-10-01']))).counts).toMatchObject({ new: 0, alreadyImported: 1 });
  expect(d.db.select().from(importPending).where(eq(importPending.userId, 'a')).all()).toHaveLength(2);
});
test('two undated lines between dated ones keep their count however the file is sorted', async () => {
  const d = await collectionDb(tmp(), cleanup);
  expect((await importCsv(d.a, mixed([null, '2026-10-01', null, '2026-10-02']))).counts).toMatchObject({ new: 4 });
  expect((await importCsv(d.a, mixed(['2026-10-02', '2026-10-01', null, null]))).counts).toMatchObject({ new: 0, alreadyImported: 4 });
  // Eine dritte undatierte Zeile ist neu.
  expect((await importCsv(d.a, mixed([null, null, null]))).counts).toMatchObject({ new: 1, alreadyImported: 2 });
});

