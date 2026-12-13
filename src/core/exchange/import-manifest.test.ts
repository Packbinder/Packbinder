import { expect, test } from 'vitest';
import type { importPending } from '../db/schema/collection';
import { importManifest, manifestDeviations, type ImportManifest } from './import-manifest';

// Spec Fremd-Import §4, Abnahme 6: `variant_hint` zählt in der Prüfsumme nur, wenn es gesetzt ist. Ein Manifest von vorher (bestehendes Konto)
// bleibt gültig, `--replace-import` eines unveränderten Altimports geht weiter. Alle Werte sind erfunden.
const row: typeof importPending.$inferSelect = { id: 'p1', userId: 'a', reason: 'csv', kind: 'card', gameId: 'demo-game', name: 'Synthetic', setName: 'SYN', number: '1', category: null,
  variant: 'plain', language: 'en', condition: 'NM', quantity: 1, purchaseMinor: 100, purchaseCurrency: 'EUR', purchaseDate: '2026-10-01', folderId: null, note: '', status: 'active',
  statusAt: null, openedFromEntryId: null, itemId: null, createdAt: '2026-10-01T00:00:00.000Z', gradeCompany: null, gradeLabel: null, gradeCert: null, variantHint: null };
// Prüfsumme dieser Zeile aus dem Stand vor `variant_hint` (fester Wert, nicht neu berechnet).
const before: ImportManifest = { version: 1, rows: { import_pending: { p1: 'KyD1mGqy2SeC115Fth9p-P' } } };
const rows = (pending: (typeof row)[]) => ({ entries: [], folders: [], ownProducts: [], pending });

test('a manifest written before variant_hint stays valid; a set hint is a change', () => {
  expect(importManifest(rows([row])).rows.import_pending).toEqual(before.rows.import_pending);
  expect(manifestDeviations(before, rows([row]))).toEqual({ missing: 0, added: 0, changed: 0 });
  expect(manifestDeviations(before, rows([{ ...row, variantHint: 'Rainbow Foil' }]))).toEqual({ missing: 0, added: 0, changed: 1 });
  expect(importManifest(rows([{ ...row, variantHint: 'Rainbow Foil' }])).rows.import_pending!.p1).not.toBe(importManifest(rows([{ ...row, variantHint: 'Etched' }])).rows.import_pending!.p1);
});
