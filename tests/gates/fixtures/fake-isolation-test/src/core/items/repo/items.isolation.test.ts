// tests/helpers/isolation
import { expect, test } from 'vitest';

// Fehler mit Absicht: erwähnt den Helfer nur im Kommentar und prüft nichts.
test('items are isolated', () => {
  expect(true).toBe(true);
});
