import { expect, test } from 'vitest';
import { formScopeFor } from './form-scope';

// Nachbesserung PR #38 (high): Formularentwürfe im Browser tragen eine Kontokennung, die die Nutzer-ID nicht enthält
// und ohne das Geheimnis der Instanz nicht zu berechnen ist.
test('the form scope is stable per account, differs between accounts and instances, and hides the user id', () => {
  const secret = 'x'.repeat(32);
  const a = formScopeFor(secret, 'user-a');
  expect(a).toMatch(/^[0-9a-f]{32}$/);
  expect(formScopeFor(secret, 'user-a')).toBe(a);
  expect(formScopeFor(secret, 'user-b')).not.toBe(a);
  expect(formScopeFor('y'.repeat(32), 'user-a')).not.toBe(a);
  expect(a).not.toContain('user-a');
});
