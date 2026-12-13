import { expect, test } from 'vitest';
import { cardNumberKey, numbersAgree } from './number';

// Nachtrag Abgleich §1: importerinterne Nummernübersetzung, jeder belegte Fall ein Test. PKMN Studio (pokemontcg.io) schreibt
// `1`, TCGdex (Packbinder) `001`; Präfixe und Druckzusätze bleiben.
test.each([
  ['025/198', '25'], ['25', '25'], ['001', '1'], ['0', '0'], ['000', '0'], [' 7 ', '7'],
  ['TG01', 'TG1'], ['TG01/TG30', 'TG1'], ['GG05', 'GG5'], ['SV001', 'SV1'], ['SV1', 'SV1'], ['RC5', 'RC5'], ['H01', 'H1'], ['SWSH001', 'SWSH1'],
  ['177a', '177A'], ['012a', '12A'], ['!', '!'], ['?', '?'], ['%3A', '%3A'], ['XY01', 'XY1'],
])('%s → %s', (input, key) => expect(cardNumberKey(input)).toBe(key));
test('leere Nummern ergeben keinen Schlüssel', () => {
  expect(cardNumberKey('')).toBeNull(); expect(cardNumberKey('  ')).toBeNull(); expect(cardNumberKey('/198')).toBeNull();
});
// TCG-17: ein Cardmarket-Treffer gilt nur, wenn die Katalognummer zur PKMN-Nummer passt; ohne PKMN-Nummer wie bisher.
const at = (number: string, set = 'zz1') => ({ set, number });
test('Nummern passen nach der Übersetzung; ohne PKMN-Nummer wird nicht geprüft, ohne Katalognummer passt nichts', () => {
  expect(numbersAgree(at('62'), '062')).toBe(true); expect(numbersAgree(at('TG01'), 'TG1')).toBe(true);
  expect(numbersAgree(at('62'), '212')).toBe(false); expect(numbersAgree(at('62'), null)).toBe(false); expect(numbersAgree(at('62'), undefined)).toBe(false);
  expect(numbersAgree(undefined, '212')).toBe(true); expect(numbersAgree(at('/198'), '212')).toBe(true);
});
// Entscheid Orchestrator (TCG-17): Celebrations Classic Collection nummeriert der Katalog `CC001`, pokemontcg.io mit der Nummer der
// Originalkarte. Ein Treffer auf eine `CC`-Nummer gilt nur für Classic-Collection-Karten aus PKMN: Set `cel25c` oder `cel25` mit `A`-Nummer.
test('CC-Nummer passt nur zu Classic-Collection-Karten aus PKMN', () => {
  expect(numbersAgree(at('2', 'cel25c'), 'CC001')).toBe(true); expect(numbersAgree(at('107', 'cel25c'), 'cc019')).toBe(true);
  expect(numbersAgree(at('15A1', 'cel25'), 'CC003')).toBe(true); expect(numbersAgree(at('113A', 'cel25'), 'CC020')).toBe(true);
  // Hauptset-Karte cel25-2 mit der Cardmarket-ID der Classic-Collection-Karte gleicher Zahl: normaler Vergleich, verworfen.
  expect(numbersAgree(at('2', 'cel25'), 'CC001')).toBe(false);
  expect(numbersAgree(at('15A1', 'zz1'), 'CC003')).toBe(false); expect(numbersAgree(at('2', 'cel25c'), 'SV001')).toBe(false);
});
