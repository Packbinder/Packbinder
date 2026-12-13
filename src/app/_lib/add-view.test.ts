import { expect, test } from 'vitest';
import { keepPurchase, LAST_KEYS, lastValuesOf, restoreLast } from '@/components/app/last-values';
import { entryInputFrom } from './add-view';

const form = (values: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(values)) f.set(k, v); return f; };

test('entry input: a catalog item, price per piece in cents, 0 € allowed, empty means none', () => {
  expect(entryInputFrom(form({ itemId: 'i1', quantity: '3', language: 'de', variant: 'plain', condition: 'NM', purchasePrice: '12,5', purchaseDate: '2026-10-01', folderId: 'f1' })))
    .toEqual({ itemId: 'i1', quantity: 3, language: 'de', variant: 'plain', condition: 'NM', purchaseMinor: 1250, purchaseDate: '2026-10-01', folderId: 'f1' });
  expect(entryInputFrom(form({ itemId: 'i1', quantity: '1', language: 'en', condition: 'sealed', purchasePrice: '0', purchaseDate: '', folderId: '' })))
    .toEqual({ itemId: 'i1', quantity: 1, language: 'en', variant: null, condition: 'sealed', purchaseMinor: 0, purchaseDate: null, folderId: null });
  expect(entryInputFrom(form({ itemId: 'i1', quantity: '1', language: 'en', condition: 'sealed', purchasePrice: ' ' })).purchaseMinor).toBeNull();
});

test('entry input: an own product goes by ownProductId, never both targets', () => {
  const input = entryInputFrom(form({ ownProductId: 'u_1', itemId: 'i1', quantity: '2', language: 'en', condition: 'sealed' }));
  expect(input).toMatchObject({ ownProductId: 'u_1', quantity: 2 });
  expect(input.itemId).toBeUndefined();
});

test('entry input: a broken quantity stays invalid for the core, a broken price is INVALID_PRICE', () => {
  expect(entryInputFrom(form({ itemId: 'i', quantity: '1.5', language: 'en', condition: 'NM' })).quantity).toBeNaN();
  expect(() => entryInputFrom(form({ itemId: 'i', quantity: '1', language: 'en', condition: 'NM', purchasePrice: '-1' }))).toThrow(expect.objectContaining({ body: expect.objectContaining({ code: 'INVALID_PRICE' }) }));
});

const options = { games: ['g1', 'g2'], folders: ['f1'], languages: ['en', 'de'], conditions: ['NM', 'EX'], currencies: ['EUR', 'USD'] };

test('last values: only the listed fields, never anything else', () => {
  expect(LAST_KEYS).not.toContain('password');
  expect(lastValuesOf({ game: 'g1', set: 'S1', number: '7', password: 'x', email: 'a@b', language: 'de', quantity: '2', purchasePrice: '1,00' }))
    .toEqual({ game: 'g1', set: 'S1', language: 'de', quantity: '2', purchasePrice: '1,00' });
});

test('last values are restored only where they still fit the options of this account', () => {
  const raw = JSON.stringify({ game: 'g2', folderId: 'foreign', language: 'fr', condition: 'EX', quantity: '0', purchasePrice: '2,50', purchaseDate: '2026-10-01', password: 'x' });
  // Ein Betrag ohne Währung stammt aus der Zeit vor den Währungen und ist EUR.
  expect(restoreLast(raw, options)).toEqual({ game: 'g2', condition: 'EX', purchasePrice: '2,50', purchaseCurrency: 'EUR', purchaseDate: '2026-10-01' });
  expect(restoreLast('{"folderId":"f1","quantity":"3","language":"de"}', options)).toEqual({ folderId: 'f1', quantity: '3', language: 'de' });
  expect(restoreLast('not json', options)).toEqual({});
  expect(restoreLast(null, options)).toEqual({});
  expect(restoreLast('[1]', options)).toEqual({});
  // Die Kaufpreis-Währung bleibt nur, wenn das Konto sie noch führt (Plan Preise T4.7a).
  expect(restoreLast('{"purchaseCurrency":"USD"}', options)).toEqual({ purchaseCurrency: 'USD' });
  expect(restoreLast('{"purchaseCurrency":"USD"}', { ...options, currencies: ['EUR'] })).toEqual({});
});

// Gegenlesen PR #51, medium 5: Betrag und Währung bleiben zusammen. Passt die gemerkte Währung nicht mehr zum Konto, wird auch der Betrag
// nicht übernommen (nie als andere Währung neu beschriftet); ein Betrag aus der Zeit vor den Währungen gilt als EUR.
test('last values and drafts keep amount and currency together', () => {
  expect(restoreLast('{"purchasePrice":"2,50","purchaseCurrency":"USD"}', options)).toEqual({ purchasePrice: '2,50', purchaseCurrency: 'USD' });
  expect(restoreLast('{"purchasePrice":"2,50","purchaseCurrency":"USD"}', { ...options, currencies: ['EUR'] })).toEqual({});
  expect(restoreLast('{"purchasePrice":"2,50"}', { ...options, currencies: ['EUR'] })).toEqual({ purchasePrice: '2,50', purchaseCurrency: 'EUR' });
  expect(restoreLast('{"purchasePrice":"2,50"}', { ...options, currencies: ['USD'] })).toEqual({});
  // Gehaltener Entwurf: dieselbe Regel; ohne Betrag bleibt nur eine passende Währung.
  expect(keepPurchase({ number: '7', purchasePrice: '3', purchaseCurrency: 'USD' }, ['EUR'])).toEqual({ number: '7' });
  expect(keepPurchase({ number: '7', purchasePrice: '3', purchaseCurrency: 'USD' }, ['EUR', 'USD'])).toEqual({ number: '7', purchasePrice: '3', purchaseCurrency: 'USD' });
  expect(keepPurchase({ number: '7', purchasePrice: '', purchaseCurrency: 'USD' }, ['EUR'])).toEqual({ number: '7', purchasePrice: '' });
  expect(keepPurchase({ purchasePrice: '3' }, ['EUR'])).toEqual({ purchasePrice: '3', purchaseCurrency: 'EUR' });
});

test('entry input: the purchase currency passes through when the form has it, otherwise the core picks the account currency', () => {
  expect(entryInputFrom(form({ itemId: 'i1', quantity: '1', language: 'en', condition: 'NM', purchasePrice: '10', purchaseCurrency: 'USD' })).purchaseCurrency).toBe('USD');
  expect(entryInputFrom(form({ itemId: 'i1', quantity: '1', language: 'en', condition: 'NM', purchasePrice: '10' }))).not.toHaveProperty('purchaseCurrency');
});

// Spec Grading §3: Das Grading geht mit dem Eintragen mit, wird aber nie als letzter Wert gemerkt.
test('entry input: the grade is sent as soon as a field is filled, so nothing is dropped silently', () => {
  const card = { itemId: 'i1', quantity: '1', language: 'en', variant: 'plain', condition: 'NM' };
  expect(entryInputFrom(form({ ...card, gradeCompany: 'PSA', gradeLabel: '10', gradeCert: 'c-1' }))).toMatchObject({ gradeCompany: 'PSA', gradeLabel: '10', gradeCert: 'c-1' });
  // Ohne Firma entscheidet der Kern (`INVALID_GRADE`); die Karte wird nicht still roh gespeichert.
  expect(entryInputFrom(form({ ...card, gradeCompany: '', gradeLabel: '10', gradeCert: '' }))).toMatchObject({ gradeLabel: '10' });
  expect(entryInputFrom(form({ ...card, gradeCompany: '', gradeLabel: '', gradeCert: 'c-1' }))).toMatchObject({ gradeCert: 'c-1' });
  expect(entryInputFrom(form({ ...card, gradeCompany: '', gradeLabel: '', gradeCert: '' }))).not.toHaveProperty('gradeCompany');
  expect(entryInputFrom(form(card))).not.toHaveProperty('gradeLabel');
});

test('last values never remember the grade', () => {
  expect(LAST_KEYS.some(key => key.startsWith('grade'))).toBe(false);
  expect(lastValuesOf({ condition: 'NM', gradeCompany: 'PSA', gradeLabel: '10', gradeCert: 'c-1' })).toEqual({ condition: 'NM' });
});
