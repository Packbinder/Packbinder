import { expect, test } from 'vitest';
import { decodeCsv, parseCsv } from './csv-parse';

// Spec CSV §1: Trennzeichen aus der Kopfzeile, Anführungszeichen, Zeilenumbruch im Feld, leere Zeilen, BOM. Zeilennummern für die Vorschau.
const rows = (text: string) => parseCsv(text).rows.map(r => [r.line, r.cells]);

test.each([
  ['semicolon', 'Name;Menge\nA;1\n'],
  ['comma', 'Name,Menge\nA,1\n'],
  ['windows line ends', 'Name;Menge\r\nA;1\r\n'],
  ['no final line end', 'Name;Menge\nA;1'],
  ['byte order mark', '﻿Name;Menge\nA;1\n'],
])('reads %s', (_label, text) => {
  expect(parseCsv(text).header).toEqual(['Name', 'Menge']);
  expect(rows(text)).toEqual([[2, ['A', '1']]]);
});

test('the delimiter comes from the header, so the other one stays in the value', () => {
  expect(parseCsv('Name;Kaufpreis\nA;12,50\n').rows[0].cells).toEqual(['A', '12,50']);
  expect(parseCsv('Name,Note\nA,x;y\n').rows[0].cells).toEqual(['A', 'x;y']);
  expect(parseCsv('"Name;x",Note,Other\nA,b,c\n').header).toEqual(['Name;x', 'Note', 'Other']);
});

test('quotes hold delimiters, doubled quotes and line breaks; the line number is where the record starts', () => {
  expect(rows('Name;Note\n"A;B";"say ""hi"""\n"C";"two\nlines\r\nhere"\nD;x\n')).toEqual([
    [2, ['A;B', 'say "hi"']], [3, ['C', 'two\nlines\r\nhere']], [6, ['D', 'x']],
  ]);
});

test('a quote inside an unquoted value is plain text', () => {
  expect(parseCsv('Name;Note\n5" Box;x\n').rows[0].cells).toEqual(['5" Box', 'x']);
});

test('empty lines are skipped and keep the numbering', () => {
  expect(rows('\n\nName;Menge\n\nA;1\n;\n   ;  \nB;2\n')).toEqual([[5, ['A', '1']], [8, ['B', '2']]]);
  expect(parseCsv('\n\nName;Menge\nA;1\n').header).toEqual(['Name', 'Menge']);
});

test('short rows are kept as they are and an open quote is an invalid file', () => {
  expect(rows('Name;Menge;Note\nA;1\n')).toEqual([[2, ['A', '1']]]);
  expect(() => parseCsv('Name;Note\n"open;x\n')).toThrow('CSV_INVALID');
});

test('a file without any header is empty', () => {
  expect(parseCsv('').header).toEqual([]);
  expect(parseCsv('﻿\r\n\r\n').header).toEqual([]);
});

// Gegenlesen #81: Die Zeilengrenze greift beim Lesen, sonst legt eine Datei voller kurzer Zeilen Millionen Zeilen an, bevor sie abgelehnt wird.
test('the line limit stops the reader as soon as it is passed', () => {
  expect(parseCsv('Name\na\nb\n', 2).rows).toHaveLength(2);
  expect(() => parseCsv('Name\na\nb\nc\n', 2)).toThrow('CSV_TOO_MANY_LINES');
  const records = () => { try { parseCsv(`Name\n${'a\n'.repeat(2_000_000)}`, 5); return null; } catch (error) { return (error as Error).message; } };
  expect(records()).toBe('CSV_TOO_MANY_LINES');
});

// Spec Fremd-Import §2: Eine erste Zeile `sep=,` oder `sep=;` legt das Trennzeichen fest und ist keine Kopfzeile; Zeilennummern zählen sie mit.
test.each([
  ['quoted comma', '"sep=,"\r\nName,Note\r\nA,x;y\r\n', ['A', 'x;y']],
  ['plain comma', 'sep=,\nName,Note\nA,x;y\n', ['A', 'x;y']],
  ['semicolon against more commas', 'sep=;\nName;Note\nA;x,y,z\n', ['A', 'x,y,z']],
  ['after a byte order mark', '\uFEFF"sep=,"\nName,Note\nA,x;y\n', ['A', 'x;y']],
])('a sep preamble (%s) sets the delimiter and counts as line 1', (_label, text, cells) => {
  expect(parseCsv(text).header).toEqual(['Name', 'Note']);
  expect(rows(text)).toEqual([[3, cells]]);
});

test('without a preamble nothing changes; sep only counts in the first line', () => {
  expect(rows('Name;Note\nsep=,\n')).toEqual([[2, ['sep=,']]]);
  expect(parseCsv('\nsep=,\nName,Note\n').header).toEqual(['sep=', '']);
  expect(parseCsv('"sep=,"\r\n').header).toEqual([]);
});

// Spec Fremd-Import §2: UTF-8 mit oder ohne BOM, UTF-16LE und UTF-16BE mit BOM, UTF-16LE ohne BOM an Null-Bytes erkannt.
const utf16le = (text: string) => new Uint8Array(Buffer.from(text, 'utf16le'));
const utf16be = (text: string) => new Uint8Array(Buffer.from(text, 'utf16le').swap16());
test.each([
  ['UTF-8', new TextEncoder().encode('Name;Ä\n')],
  ['UTF-8 with BOM', new TextEncoder().encode('\uFEFFName;Ä\n')],
  ['UTF-16LE with BOM', utf16le('\uFEFFName;Ä\n')],
  ['UTF-16BE with BOM', utf16be('\uFEFFName;Ä\n')],
  ['UTF-16LE without BOM', utf16le('Name;Ä\n')],
])('decodes %s', (_label, bytes) => {
  expect(parseCsv(decodeCsv(bytes)).header).toEqual(['Name', 'Ä']);
});

test('a Dragon Shield style file in UTF-16LE without BOM keeps its preamble and line numbers', () => {
  const text = decodeCsv(utf16le('"sep=,"\r\nCard Name,Quantity\r\n"A, B",1\r\n'));
  expect(parseCsv(text).header).toEqual(['Card Name', 'Quantity']);
  expect(rows(text)).toEqual([[3, ['A, B', '1']]]);
});

test('broken text is an invalid file in every encoding', () => {
  expect(() => decodeCsv(new Uint8Array([0x4e, 0x61, 0x6d, 0x65, 0xff, 0x0a]))).toThrow('CSV_INVALID');
  expect(() => decodeCsv(new Uint8Array([0xff, 0xfe, 0x41, 0x00, 0x42]))).toThrow('CSV_INVALID');
  expect(() => decodeCsv(new Uint8Array([0xff, 0xfe, 0x00, 0xd8, 0x41, 0x00]))).toThrow('CSV_INVALID');
  expect(decodeCsv(new Uint8Array([]))).toBe('');
});
