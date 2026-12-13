import { expect, test } from 'vitest';
import { visibleFailure } from './use-action-form';

// Nachbesserung PR #37: Ein Code mit Feldzuordnung, dessen Feld es im Formular nicht gibt (z. B. UNKNOWN_GAME → gameId im
// Bearbeiten-Dialog), wird zur allgemeinen Meldung, statt unsichtbar zu bleiben.
test('a field code without that field in the form becomes a general message', () => {
  const fields = new Set(['quantity', 'note']);
  const has = (name: string) => fields.has(name);
  expect(visibleFailure({ ok: false, code: 'UNKNOWN_GAME', field: 'gameId' }, has)).toEqual({ ok: false, code: 'UNKNOWN_GAME' });
  expect(visibleFailure({ ok: false, code: 'INVALID_QUANTITY', field: 'quantity' }, has)).toEqual({ ok: false, code: 'INVALID_QUANTITY', field: 'quantity' });
  expect(visibleFailure({ ok: false, code: 'NOT_FOUND', details: { x: 1 } }, has)).toEqual({ ok: false, code: 'NOT_FOUND', details: { x: 1 } });
});
