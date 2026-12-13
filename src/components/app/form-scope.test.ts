import { expect, test, vi } from 'vitest';
import { discardBrowserDrafts } from './form-state';
import { accountSwitched } from './form-scope';

// Nachbesserung PR #38 (high, dritte Runde): Der Tab merkt sich die Kennung der ersten Seite; liefert ein späterer
// Server-Render eine andere, verwirft er Entwürfe und letzte Werte und lädt hart neu.
test('only a different scope after the first one counts as an account switch', () => {
  expect(accountSwitched('scope-a', 'scope-a')).toBe(false);
  expect(accountSwitched('scope-a', 'scope-b')).toBe(true);
});

test('discarding removes every draft and every set of last values, nothing else', () => {
  const fake = () => {
    const map = new Map<string, string>();
    return { map, store: { get length() { return map.size; }, key: (i: number) => [...map.keys()][i] ?? null,
      getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) } };
  };
  const session = fake(); const local = fake();
  session.map.set('packbinder:form:add-card', '{}'); session.map.set('packbinder:form:account-profile', '{}'); session.map.set('other', 'x');
  local.map.set('packbinder:last:card:scope-a', '{}'); local.map.set('packbinder:last:sealed:scope-a', '{}'); local.map.set('theme', 'calm');
  vi.stubGlobal('sessionStorage', session.store); vi.stubGlobal('localStorage', local.store);
  discardBrowserDrafts();
  expect([...session.map.keys()]).toEqual(['other']);
  expect([...local.map.keys()]).toEqual(['theme']);
  vi.unstubAllGlobals();
});
