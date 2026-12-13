import { expect, test } from 'vitest';
import { canChooseLanguage, ownProductDefaults, pendingReasonKey, pendingSearchQuery, PENDING_REASON_KEYS, pendingTraits } from './pending-lines';

// Reine Hilfsfunktionen der Liste „Zu klären“ (Nachtrag Abgleich §2, K3): Vorbelegung der Suche, Anzeige des Grunds und Startwerte
// beim Zuordnen. Namen sind erfunden.

test('the search is prefilled with the name (the catalog search matches names), else with the number', () => {
  expect(pendingSearchQuery({ name: '  Synthetic   Card  ex ', number: '25/198' })).toBe('Synthetic Card ex');
  expect(pendingSearchQuery({ name: '', number: '025/198' })).toBe('025/198');
  expect(pendingSearchQuery({ name: ' ', number: null })).toBe('');
  expect(pendingSearchQuery({ name: 'x'.repeat(150), number: null })).toHaveLength(100);
});

test('every reason code of the importer has its own text, unknown codes fall back to a general one', () => {
  for (const code of ['unmatched-no-id', 'unmatched-not-found', 'unmatched-ambiguous', 'variant-not-allowed', 'unsupported-language', 'language-choice',
    'language-not-allowed', 'other-game', 'invalid-condition', 'invalid-quantity', 'unknown-status', 'order', 'order-likely-duplicate', 'csv', 'csv-likely-duplicate']) expect(pendingReasonKey(code)).not.toBe('other');
  expect(new Set(Object.values(PENDING_REASON_KEYS)).size).toBe(15);
  // Bestellungen (Spec Bestellungen §3).
  expect([pendingReasonKey('order'), pendingReasonKey('order-likely-duplicate')]).toEqual(['order', 'orderLikelyDuplicate']);
  expect(pendingReasonKey('language-choice')).toBe('languageChoice');
  expect(pendingReasonKey('something-new')).toBe('other');
});

test('assign starts with the row values where the chosen object allows them, else with its first ones', () => {
  const hit = { kind: 'card' as const, languages: ['en', 'de'], variants: [{ id: 'plain', label: 'Normal' }, { id: 'reverse', label: 'Reverse' }] };
  expect(pendingTraits({ language: 'de', variant: 'reverse', condition: 'EX', quantity: 2 }, hit)).toEqual({ language: 'de', variant: 'reverse', condition: 'EX', quantity: 2 });
  expect(pendingTraits({ language: 'ko', variant: 'holo', condition: null, quantity: 0 }, hit)).toEqual({ language: 'en', variant: 'plain', condition: 'NM', quantity: 1 });
  const sealed = { kind: 'sealed' as const, languages: ['en'], variants: [] };
  expect(pendingTraits({ language: 'en', variant: null, condition: 'damaged', quantity: 3 }, sealed)).toEqual({ language: 'en', variant: null, condition: 'damaged', quantity: 3 });
  expect(pendingTraits({ language: null, variant: null, condition: 'NM', quantity: 3 }, sealed)).toEqual({ language: 'en', variant: null, condition: 'sealed', quantity: 3 });
});

// Spec Fremd-Import §2: Ein Druck aus der Datei ohne Abbildung verlangt eine ausdrückliche Wahl; die erste Variante wird dann nicht vorbelegt.
test('a print hint from a foreign file leaves the variant open; without a hint nothing changes', () => {
  const hit = { kind: 'card' as const, languages: ['en'], variants: [{ id: 'plain', label: 'Normal' }, { id: 'reverse', label: 'Reverse' }] };
  expect(pendingTraits({ language: 'en', variant: null, variantHint: 'Rainbow Foil', condition: 'NM', quantity: 1 }, hit).variant).toBeNull();
  expect(pendingTraits({ language: 'en', variant: null, variantHint: null, condition: 'NM', quantity: 1 }, hit).variant).toBe('plain');
  expect(pendingTraits({ language: 'en', variant: 'reverse', variantHint: null, condition: 'NM', quantity: 1 }, hit).variant).toBe('reverse');
  expect(pendingTraits({ language: 'en', variant: null, variantHint: 'Rainbow Foil', condition: 'NM', quantity: 1 }, { kind: 'sealed', languages: ['en'], variants: [] }).variant).toBeNull();
});

test('choosing a language needs the unclear-language reason and an object found by the import', () => {
  expect(canChooseLanguage({ reason: 'language-choice', itemId: 'item-1' })).toBe(true);
  expect(canChooseLanguage({ reason: 'language-choice', itemId: null })).toBe(false);
  expect(canChooseLanguage({ reason: 'unmatched-not-found', itemId: 'item-1' })).toBe(false);
});

// Gegenlesen PR #61, Befund 3: „Als eigenes Produkt anlegen“ fragt fehlende Angaben ab; Startwerte aus der Zeile, sonst die erste
// Sprache des Spiels, versiegelt und Menge 1.
test('own product starts with the row values or the first game language, sealed and quantity 1', () => {
  expect(ownProductDefaults({ language: null, condition: null, quantity: 0, languages: ['en', 'de'] })).toEqual({ language: 'en', condition: 'sealed', quantity: 1 });
  expect(ownProductDefaults({ language: 'de', condition: 'damaged', quantity: 3, languages: ['en', 'de'] })).toEqual({ language: 'de', condition: 'damaged', quantity: 3 });
  expect(ownProductDefaults({ language: 'ko', condition: 'NM', quantity: 2, languages: ['en'] })).toEqual({ language: 'en', condition: 'sealed', quantity: 2 });
});
