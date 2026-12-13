import { expect, test, vi } from 'vitest';
import { peekDraft, saveDraft, unwrapDraft, wrapDraft } from './form-state';

// Nachbesserung PR #38 (high): Ein Entwurf gilt nur für das Konto, das ihn angelegt hat.
test('a draft comes back only for the same account scope', () => {
  const raw = wrapDraft('scope-a', { number: '7', purchasePrice: '1,00' });
  expect(raw).not.toContain('user');
  expect(unwrapDraft(raw, 'scope-a')).toEqual({ number: '7', purchasePrice: '1,00' });
  expect(unwrapDraft(raw, 'scope-b')).toBeNull();
  expect(unwrapDraft(raw, '')).toBeNull();
});

test('drafts without scope, broken JSON or arrays are dropped', () => {
  expect(unwrapDraft(JSON.stringify({ number: '7' }), 'scope-a')).toBeNull();
  expect(unwrapDraft('not json', 'scope-a')).toBeNull();
  expect(unwrapDraft(JSON.stringify({ scope: 'scope-a', values: [1] }), 'scope-a')).toBeNull();
  expect(unwrapDraft(null, 'scope-a')).toBeNull();
  // Ohne Konto (Anmeldeseiten) gilt die leere Kennung, aber nur für Entwürfe ohne Konto.
  expect(unwrapDraft(wrapDraft('', { email: 'x@example.test' }), '')).toEqual({ email: 'x@example.test' });
});

// Startwerte entstehen im Render, den React verwerfen und wiederholen darf: Lesen verbraucht den eigenen Entwurf nicht,
// ein fremder wird dabei gelöscht.
test('peeking a draft keeps the own one for a repeated render and deletes a foreign one', () => {
  const store = new Map<string, string>();
  vi.stubGlobal('sessionStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
  saveDraft('add-card', 'scope-a', { number: '7' });
  expect(peekDraft('add-card', 'scope-a')).toEqual({ number: '7' });
  expect(peekDraft('add-card', 'scope-a')).toEqual({ number: '7' });
  expect(peekDraft('add-card', 'scope-b')).toBeNull();
  expect(store.size).toBe(0);
  vi.unstubAllGlobals();
});
