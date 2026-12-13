import { expect, test } from 'vitest';
import { pickLocale } from './pick-locale';

test.each([
  [null, 'de-DE,de;q=0.9,en;q=0.8', 'de'],
  [null, 'en-GB,en;q=0.9', 'en'],
  [null, 'fr-FR,fr;q=0.9', 'en'],
  [null, 'fr-FR,de;q=0.5', 'de'],
  [null, 'en;q=0.4,de;q=0.9', 'de'],
  [null, 'de;q=0,en;q=0.1', 'en'],
  [null, null, 'en'],
  [null, '*', 'en'],
  ['de', 'en-US', 'de'],
  ['en', 'de-DE', 'en'],
  ['fr', 'de-DE', 'de'],
])('account %s, browser %s → %s', (account, header, expected) => {
  expect(pickLocale(account, header)).toBe(expected);
});
