import { expect, test } from 'vitest';
import { emptyTotals, type ValueTotals } from '@/core/pricing/value';
import type { SnapshotDay } from '@/core/pricing/snapshot';
import { chartPoints, entryPatch, parseMoney, priceSourceNotes, saleFromForm, toTotals } from './collection-view';

const totals = (patch: Partial<ValueTotals>): ValueTotals => ({ ...emptyTotals(), ...patch });

test('totals: value is market plus purchase fallback, never 0 € without a valued piece', () => {
  expect(toTotals(totals({ market: { a: { minor: 900, pieces: 2 } }, purchaseFallback: { minor: 300, pieces: 1 }, withoutValue: { pieces: 4 },
    cost: { minor: 1000, pieces: 3, unknownPieces: 4 }, difference: { minor: 200, comparablePieces: 3 }, priceDay: '2026-10-20', hints: ['fetch-failed'] })))
    .toEqual({ valueMinor: 1200, marketMinor: 900, fallbackMinor: 300, fallbackPieces: 1, withoutValue: 4, costMinor: 1000, differenceMinor: 200,
      comparablePieces: 3, pieces: 7, priceDay: '2026-10-20', hints: ['fetch-failed'], heldPieces: 0, currency: 'EUR', notableDay: '2026-10-20' });
  expect(toTotals(totals({}), 'USD').currency).toBe('USD');
  // Nur Stücke ohne Wert: Richtwert und Differenz „kein Wert“; ohne bekannten Kaufpreis auch der Einstand.
  expect(toTotals(totals({ withoutValue: { pieces: 3 }, cost: { minor: 0, pieces: 0, unknownPieces: 3 } })))
    .toMatchObject({ valueMinor: null, differenceMinor: null, costMinor: null, pieces: 3 });
  // Geschenkt (Einstand 0 €) bleibt 0 €.
  expect(toTotals(totals({ withoutValue: { pieces: 1 }, cost: { minor: 0, pieces: 1, unknownPieces: 0 } }))).toMatchObject({ costMinor: 0, valueMinor: null });
  expect(toTotals(undefined)).toMatchObject({ valueMinor: null, costMinor: null, pieces: 0 });
});

test('chart points: days without a stand stay out (gap), source off is flagged, no valued piece stays null', () => {
  const day = (d: string, patch: Partial<SnapshotDay>): SnapshotDay => ({ day: d, valueMinor: null, costMinor: null, costKnown: true, pieces: 0, piecesWithoutValue: 0, market: {}, purchaseFallbackMinor: 0, priceDay: null, hints: [], imported: false, currencies: {}, ...patch });
  const points = chartPoints([
    day('2026-10-01', { valueMinor: 1500, costMinor: 1000, pieces: 2, market: { a: { minor: 1200, pieces: 1 } }, purchaseFallbackMinor: 300, priceDay: '2026-09-30' }),
    day('2026-10-02', {}),
    day('2026-10-03', { valueMinor: 900, costMinor: 1000, pieces: 2, purchaseFallbackMinor: 900, hints: ['source-off'] }),
    day('2026-10-04', { valueMinor: null, costMinor: 1000, pieces: 2, piecesWithoutValue: 2 }),
    // Einstand unbekannt (kein Kaufpreis bekannt): nie 0 €.
    day('2026-10-05', { valueMinor: 700, costMinor: 0, costKnown: false, pieces: 1, market: { a: { minor: 700, pieces: 1 } } }),
  ]);
  expect(points).toEqual([
    { day: '2026-10-01', valueMinor: 1500, marketMinor: 1200, fallbackMinor: 300, costMinor: 1000, withoutValue: 0, sourceOff: false, priceDay: '2026-09-30' },
    { day: '2026-10-03', valueMinor: 900, marketMinor: null, fallbackMinor: 900, costMinor: 1000, withoutValue: 0, sourceOff: true, priceDay: null },
    { day: '2026-10-04', valueMinor: null, marketMinor: null, fallbackMinor: null, costMinor: 1000, withoutValue: 2, sourceOff: false, priceDay: null },
    { day: '2026-10-05', valueMinor: 700, marketMinor: 700, fallbackMinor: null, costMinor: null, withoutValue: 0, sourceOff: false, priceDay: null },
  ]);
});

test('money input: comma or point, up to two decimals, empty is no price', () => {
  expect(parseMoney('12,50')).toBe(1250);
  expect(parseMoney(' 4.5 ')).toBe(450);
  expect(parseMoney('0')).toBe(0);
  expect(parseMoney('')).toBeNull();
  for (const bad of ['-1', '1,234', 'abc', '1e3', '12,5,0']) expect(() => parseMoney(bad), bad).toThrow('INVALID_PRICE');
});

test('entry patch from the edit form: only editable fields, empty means none, never the object', () => {
  const form = (entries: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(entries)) f.set(k, v); return f; };
  expect(entryPatch(form({ quantity: '3', language: 'de', condition: 'EX', variant: 'plain', purchasePrice: '12,50', purchaseDate: '2026-10-01', folderId: 'f1', note: 'x', itemId: 'evil' })))
    .toEqual({ quantity: 3, language: 'de', condition: 'EX', variant: 'plain', purchaseMinor: 1250, purchaseDate: '2026-10-01', folderId: 'f1', note: 'x' });
  // Sealed ohne Variante; leere Felder heißen „kein Kaufpreis“, „kein Datum“, „ohne Ordner“.
  expect(entryPatch(form({ quantity: '1', language: 'en', condition: 'sealed', purchasePrice: '', purchaseDate: '', folderId: '', note: '' })))
    .toEqual({ quantity: 1, language: 'en', condition: 'sealed', purchaseMinor: null, purchaseDate: null, folderId: null, note: '' });
  expect(entryPatch(form({ quantity: '2,5', language: 'en', condition: 'NM' })).quantity).toBeNaN();
});

// Spec Verkaufen §1: Beträge wie beim Kaufpreis, Fehler am eigenen Feld; leere Beträge heißen unbekannt bzw. keine Gebühren.
test('sale from the dialog: amounts with their own codes, empty means unknown, note only when sent', () => {
  const form = (entries: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(entries)) f.set(k, v); return f; };
  expect(saleFromForm(form({ saleDate: '2026-10-20', salePrice: '4,50', saleCurrency: 'EUR', saleFees: '0.5', salePlatform: 'eBay', note: 'n', itemId: 'evil' })))
    .toEqual({ date: '2026-10-20', priceMinor: 450, currency: 'EUR', feesMinor: 50, platform: 'eBay', note: 'n' });
  expect(saleFromForm(form({ saleDate: '2026-10-20', salePrice: '', saleCurrency: 'USD', saleFees: '', salePlatform: '' })))
    .toEqual({ date: '2026-10-20', priceMinor: null, currency: 'USD', feesMinor: null, platform: '' });
  expect(() => saleFromForm(form({ salePrice: '-1' }))).toThrow('INVALID_SALE_PRICE');
  expect(() => saleFromForm(form({ salePrice: '1', saleFees: 'x' }))).toThrow('INVALID_SALE_FEES');
});

// Plan Preise T4.7a: eine Reihe je Währung aus `SnapshotDay.currencies`, nie addiert; ein Tag ohne Anteil der Währung ist eine Lücke.
test('chart points per currency: USD from the currency part, EUR from the columns; a day without that part is a gap', () => {
  const day = (d: string, patch: Partial<SnapshotDay>): SnapshotDay => ({ day: d, valueMinor: 1234, costMinor: 1000, costKnown: true, pieces: 1, piecesWithoutValue: 0, market: { a: { minor: 1234, pieces: 1 } }, purchaseFallbackMinor: 0, priceDay: d, hints: [], imported: false, currencies: {}, ...patch });
  const usd = { valueMinor: 3950, costMinor: 0, costKnown: false, pieces: 1, piecesWithoutValue: 0, market: { tcgcsv: { minor: 3950, pieces: 1 } }, purchaseFallbackMinor: 0, priceDay: '2026-10-24', hints: [], imported: false };
  const days = [day('2026-10-23', {}), day('2026-10-24', { currencies: { USD: usd } })];
  expect(chartPoints(days).map(p => p.valueMinor)).toEqual([1234, 1234]);
  expect(chartPoints(days, 'EUR')).toEqual(chartPoints(days));
  expect(chartPoints(days, 'USD')).toEqual([{ day: '2026-10-24', valueMinor: 3950, marketMinor: 3950, fallbackMinor: null, costMinor: null, withoutValue: 0, sourceOff: false, priceDay: '2026-10-24' }]);
});

// Plan Preise T4.7 (Spec §7.7b): eine Fußzeile je Seite nennt nur Quellen sichtbarer Marktwerte, je Quelle einmal mit Währung und
// jüngstem Stand; ohne Marktwert keine.
test('price footer notes: each source once with currency and newest day; none without a market value', () => {
  expect(priceSourceNotes([
    { source: 'cardmarket', currency: 'EUR', priceDay: '2026-10-20' }, { source: null, currency: 'EUR', priceDay: null },
    { source: 'tcgcsv', currency: 'USD', priceDay: '2026-10-21' }, { source: 'cardmarket', currency: 'EUR', priceDay: '2026-10-22' },
  ])).toEqual([
    { id: 'cardmarket', name: 'Cardmarket', currency: 'EUR', attribution: { de: 'Preisdaten: Cardmarket', en: 'Price data: Cardmarket' }, day: '2026-10-22' },
    { id: 'tcgcsv', name: 'TCGplayer', currency: 'USD', attribution: { de: 'Preisdaten: TCGplayer über TCGCSV', en: 'Price data: TCGplayer via TCGCSV' }, day: '2026-10-21' },
  ]);
  expect(priceSourceNotes([{ source: null, currency: 'EUR', priceDay: null }])).toEqual([]);
});

// Datenstand am Wert nur, wenn er auffällt: älter als ein Tag, Abruf gescheitert oder zu alt (Spec §7.7b).
test('data date at a value only when it stands out', () => {
  expect(toTotals(totals({ priceDay: '2026-10-24' }), 'EUR', '2026-10-25').notableDay).toBeNull();
  expect(toTotals(totals({ priceDay: '2026-10-25' }), 'EUR', '2026-10-25').notableDay).toBeNull();
  expect(toTotals(totals({ priceDay: '2026-10-23' }), 'EUR', '2026-10-25').notableDay).toBe('2026-10-23');
  expect(toTotals(totals({ priceDay: '2026-10-25', hints: ['fetch-failed'] }), 'EUR', '2026-10-25').notableDay).toBe('2026-10-25');
  expect(toTotals(totals({ priceDay: '2026-10-25', hints: ['stale'] }), 'EUR', '2026-10-25').notableDay).toBe('2026-10-25');
  expect(toTotals(totals({ priceDay: null }), 'EUR', '2026-10-25').notableDay).toBeNull();
});

// Spec Grading §3: Bearbeiten setzt und entfernt das Grading; „Nicht gegradet“ heißt roh, auch wenn in Note oder Zertifikat noch etwas steht.
test('entry patch: grade fields only when the form has them; no company means raw', () => {
  const form = (entries: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(entries)) f.set(k, v); return f; };
  const base = { quantity: '1', language: 'en', condition: 'NM' };
  expect(entryPatch(form({ ...base, gradeCompany: 'PSA', gradeLabel: ' 10 ', gradeCert: 'c-1' }))).toMatchObject({ gradeCompany: 'PSA', gradeLabel: ' 10 ', gradeCert: 'c-1' });
  expect(entryPatch(form({ ...base, gradeCompany: 'PSA', gradeLabel: '', gradeCert: '' }))).toMatchObject({ gradeCompany: 'PSA', gradeLabel: null, gradeCert: null });
  expect(entryPatch(form({ ...base, gradeCompany: '', gradeLabel: '10', gradeCert: 'c-1' }))).toMatchObject({ gradeCompany: null, gradeLabel: null, gradeCert: null });
  expect(entryPatch(form(base))).not.toHaveProperty('gradeCompany');
});
