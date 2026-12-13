import { expect, test } from 'vitest';
import { collectLines, contentLines, currencySign, inputToMinor, lineError, lineKey, lineOfHit, minorToInput, nextLineKey, openCount, todayForInput, tooManyLines, type DraftLine } from './opening-view-lines';

// Reine Hilfsfunktionen der Öffnen-Oberfläche (Plan O3, Nachbesserung PR #59): gleiche Zeilen werden addiert, leere fliegen heraus,
// Beträge gehen als ganze Cent hin und zurück, der Name bleibt im Entwurf, Preise von Hand gehen in der Währung der Öffnung.

const line = (patch: Partial<DraftLine> = {}): DraftLine => ({
  key: 'k', kind: 'sealed', name: 'Synthetic Box', itemId: 'item-1', ownProductId: null, quantity: 1, language: 'en', variant: null, condition: 'sealed',
  priceText: '', note: '', ...patch,
});

test('collectLines adds equal lines and drops empty ones, never cutting anything off', () => {
  const lines = [line({ key: 'a', quantity: 2 }), line({ key: 'a', quantity: 1 }), line({ key: 'b', itemId: null, ownProductId: 'own-1', quantity: 3 }),
    line({ key: 'empty', quantity: 0 }), line({ key: 'blank', itemId: null, ownProductId: null })];
  expect(collectLines(lines)).toEqual([
    expect.objectContaining({ key: 'a', quantity: 3, itemId: 'item-1', name: 'Synthetic Box' }),
    expect.objectContaining({ key: 'b', quantity: 3, ownProductId: 'own-1' }),
  ]);
  // Reihenfolge der ersten Nennung bleibt. Über 200 verschiedene Zeilen wird nichts still geschnitten (Codeprüfung 02.11.2026):
  // der Dialog meldet die Grenze und sendet nicht.
  const many = Array.from({ length: 201 }, (_, n) => line({ key: `k${n}`, note: `n${n}` }));
  expect(collectLines(many)).toHaveLength(201);
  expect(contentLines(many, 'EUR')).toHaveLength(201);
  expect(collectLines(many)[0].note).toBe('n0');
  expect(tooManyLines(many)).toBe(true);
  expect(tooManyLines(many.slice(0, 200))).toBe(false);
  expect(tooManyLines([...many.slice(0, 200), line({ key: 'again', note: 'n0' })])).toBe(false);
  // Verschiedene Merkmale bleiben getrennt, auch bei gleichem Objekt.
  expect(collectLines([line({ key: 'x' }), line({ key: 'x', condition: 'damaged' }), line({ key: 'x', note: 'hinweis' })])).toHaveLength(3);
});

// Nachbesserung PR #59, medium 6: Zeilen mit verschiedenem Preis von Hand (oder automatisch neben von Hand) bleiben getrennt.
test('only lines with the same price and the same manual state are merged', () => {
  const merged = collectLines([line({ key: 'a', priceText: '1' }), line({ key: 'b', priceText: '2' }), line({ key: 'c' }), line({ key: 'd', priceText: '1,00' })]);
  expect(merged.map(l => [l.priceText, l.quantity])).toEqual([['1', 2], ['2', 1], ['', 1]]);
  expect(contentLines(merged, 'EUR').reduce((sum, l) => sum + (l.purchaseMinor ?? 0) * l.quantity, 0)).toBe(400);
});

test('lineKey ignores quantity, keeps the traits and the manual price', () => {
  expect(lineKey(line({ key: '1' }))).toBe(lineKey(line({ key: '2', quantity: 5 })));
  expect(lineKey(line())).not.toBe(lineKey({ ...line(), variant: 'plain' }));
  expect(lineKey(line())).not.toBe(lineKey(line({ priceText: '3' })));
});

// Nachbesserung PR #59, medium 8: Preise von Hand gehen ausdrücklich in der Währung der Öffnung, automatische ohne Preis.
test('content lines carry the manual price in the currency of the opening', () => {
  expect(contentLines([line({ priceText: '12,3' }), line({ key: 'b', itemId: 'item-2' })], 'USD')).toEqual([
    { itemId: 'item-1', ownProductId: null, quantity: 1, language: 'en', variant: null, condition: 'sealed', note: '', purchaseMinor: 1230, purchaseCurrency: 'USD' },
    { itemId: 'item-2', ownProductId: null, quantity: 1, language: 'en', variant: null, condition: 'sealed', note: '', purchaseMinor: null },
  ]);
});

// Nachbesserung PR #59, high 5: eine Nachkommastelle zählt Zehner-Cent.
test('money goes to the input and back as whole minors; empty means none', () => {
  expect(minorToInput(1234)).toBe('12,34');
  expect(minorToInput(1234, false)).toBe('12.34');
  expect(minorToInput(0)).toBe('0,00');
  expect(minorToInput(null)).toBe('');
  expect(inputToMinor('12,34')).toBe(1234);
  expect(inputToMinor('12.34')).toBe(1234);
  expect(inputToMinor('12,3')).toBe(1230);
  expect(inputToMinor('0,5')).toBe(50);
  expect(inputToMinor('0')).toBe(0);
  expect(inputToMinor(' 5 ')).toBe(500);
  expect(inputToMinor('')).toBeNull();
  expect(inputToMinor('   ')).toBeNull();
  expect(() => inputToMinor('1,234')).toThrow('INVALID_PRICE');
  expect(() => inputToMinor('-3')).toThrow('INVALID_PRICE');
  expect(() => inputToMinor('abc')).toThrow('INVALID_PRICE');
  expect(inputToMinor('100000')).toBe(10_000_000);
  expect(() => inputToMinor('12345678')).toThrow('INVALID_PRICE');
});

test('currency sign: the account currencies, unknown stays the code', () => {
  expect(currencySign('EUR')).toBe('€');
  expect(currencySign('USD')).toBe('$');
  expect(currencySign('GBP')).toBe('GBP');
});

test('the date starts today in the timezone of the instance', () => {
  // 23:30 UTC ist in Berlin schon der nächste Tag.
  expect(todayForInput('Europe/Berlin', new Date('2026-10-28T23:30:00Z'))).toBe('2026-10-29');
  expect(todayForInput('UTC', new Date('2026-10-28T23:30:00Z'))).toBe('2026-10-28');
});

// Codeprüfung 02.11.2026 (medium): jede neue Zeile bekommt einen eigenen Schlüssel, auch nach Entfernen und erneutem Hinzufügen.
test('a new line never reuses the key of a line still in the dialog', () => {
  let lines: DraftLine[] = [];
  const add = (id: string) => { lines = [...lines, line({ key: nextLineKey(lines, id), itemId: id })]; };
  add('a'); add('b'); lines = lines.filter(l => l.itemId !== 'a'); add('b');
  expect(new Set(lines.map(l => l.key)).size).toBe(2);
  const removed = lines.filter(l => l.key !== lines[0].key);
  expect(removed).toHaveLength(1);
});

// Codeprüfung 02.11.2026 (medium): nach einer Teilöffnung zählt die Stückzahl nur bis zur Restmenge.
test('the opened count stays within the remaining quantity', () => {
  expect(openCount(2, 1)).toBe(1);
  expect(openCount(2, 3)).toBe(2);
  expect(openCount(5, 3)).toBe(3);
  expect(openCount(0, 3)).toBe(1);
  expect(openCount(4, undefined)).toBe(1);
});

// Spec Grading §1: Rohkarte und PSA 10 im selben Dialog bleiben zwei Zeilen, und das Merkmal geht mit.
test('a raw and a graded line stay two lines and the grade is sent', () => {
  const raw = line({ key: 'raw', kind: 'card', variant: 'plain', condition: 'NM' });
  const psa = { ...raw, key: 'psa', gradeCompany: 'PSA', gradeLabel: '10', gradeCert: 'c-1' };
  expect(lineKey(raw)).not.toBe(lineKey(psa));
  expect(lineKey(psa)).not.toBe(lineKey({ ...psa, gradeCert: 'c-2' }));
  expect(collectLines([raw, psa, psa])).toHaveLength(2);
  expect(contentLines([raw, psa], 'EUR').map(l => [l.quantity, l.gradeCompany, l.gradeLabel, l.gradeCert])).toEqual([[1, undefined, undefined, undefined], [1, 'PSA', '10', 'c-1']]);
});

test('a chosen grade goes into the line, a sealed hit never has one; half a grade is a line error', () => {
  const hit = { id: 'c1', kind: 'card' as const, own: false, name: 'Karte', category: null, set: null, number: null, languages: ['en'], variants: [{ id: 'plain', label: 'Normal' }] };
  const traits = { language: 'en', condition: 'NM', variant: 'plain', gradeCompany: 'PSA', gradeLabel: '10', gradeCert: 'c-1' };
  expect(lineOfHit('k', hit, traits)).toMatchObject({ gradeCompany: 'PSA', gradeLabel: '10', gradeCert: 'c-1' });
  expect(lineOfHit('k', { ...hit, kind: 'sealed' }, traits).gradeCompany).toBeUndefined();
  // Ohne Firma bleibt die Eingabe an der Zeile stehen und meldet sich, statt still wegzufallen; ganz leer ist die Karte roh.
  const noCompany = lineOfHit('k', hit, { ...traits, gradeCompany: '', gradeCert: '' });
  expect(noCompany.gradeLabel).toBe('10');
  expect(lineError(noCompany)).toBe('INVALID_GRADE');
  expect(lineError(line({ kind: 'card', variant: 'plain', gradeCert: 'c-1' }))).toBe('INVALID_GRADE');
  expect(contentLines([noCompany], 'EUR')[0].gradeLabel).toBe('10');
  expect(lineOfHit('k', hit, { language: 'en', condition: 'NM', variant: 'plain', gradeCompany: '', gradeLabel: '', gradeCert: '' }).gradeLabel).toBeUndefined();
  expect(lineError(line({ kind: 'card', variant: 'plain', gradeCompany: 'PSA' }))).toBe('INVALID_GRADE');
  expect(lineError(line({ kind: 'card', variant: 'plain', gradeCompany: 'PSA', gradeLabel: '10' }))).toBe('');
});
