import { expect, test } from 'vitest';
import { pickIdeaText } from './idea-text';

// Plan Umzug I2 (Spec §4): Titel und kurzer Text in der Sprache der Seite, sonst die andere; beide fehlen nie ganz
// (mindestens ein Titel je Idee). Der Kern liefert `null` für eine fehlende Sprache (docs/architektur/ideen.md).
test('the text of the page locale, otherwise the other locale, otherwise empty', () => {
  const both = { de: 'Titel', en: 'Title' };
  expect(pickIdeaText(both, 'de')).toBe('Titel');
  expect(pickIdeaText(both, 'en')).toBe('Title');
  expect(pickIdeaText({ de: 'Titel', en: null }, 'de')).toBe('Titel');
  expect(pickIdeaText({ de: 'Titel', en: null }, 'en')).toBe('Titel');
  expect(pickIdeaText({ de: null, en: 'Title' }, 'en')).toBe('Title');
  expect(pickIdeaText({ de: null, en: 'Title' }, 'de')).toBe('Title');
  expect(pickIdeaText({ de: null, en: null }, 'de')).toBe('');
  expect(pickIdeaText({ de: null, en: null }, 'en')).toBe('');
});
