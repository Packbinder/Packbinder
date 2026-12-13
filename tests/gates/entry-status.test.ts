import { globSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { entryAccesses } from './entry-status-rules';

// Plan Öffnen O1: Leser zählen nur aktive Posten (Spec Öffnen §1). Jede Abfrage auf `collection_entry` – auch unter `repo/` – nennt den
// Status oder steht hier mit Grund. Ein neuer Leser ohne Status macht das Gate rot; ein veralteter Eintrag auch.
const EXCEPTIONS: Record<string, string> = {
  'src/core/db/schema/collection.ts#collectionEntry': 'Definition der Tabelle',
  'src/core/db/schema/collection.ts#importPending': 'Fremdschlüssel der Liste „Zu klären“ auf die Herkunft (Nachtrag Abgleich §2), keine Abfrage',
  'src/core/db/schema/collection.ts#entryPhoto': 'Fremdschlüssel des Fotos auf seinen Posten (Spec Bilder B4), keine Abfrage',
  'src/core/db/schema/collection.ts#photoRestore': 'Fremdschlüssel der ID-Abbildung auf den neuen Posten (Spec Bilder B4), keine Abfrage',
  'src/core/collection/repo/photos.ts#ownEntry': 'Foto gehört zu jedem eigenen Posten, auch verkauft oder geöffnet',
  'src/core/collection/repo/photos.ts#releaseSubject': 'Status wird gelesen, die Freigabe lehnt `ordered` ab (requestPhotoRelease)',
  'src/core/collection/repo/photos.ts#addRestoreMapping': 'Wiederhergestellte Posten jedes Status bekommen ihr Foto',
  'src/core/collection/repo/store.ts#entry': 'ein eigener Posten per ID: Schreibprüfungen, Öffnen, Archiv',
  'src/core/collection/repo/store.ts#insertEntry': 'Schreibweg',
  'src/core/collection/repo/store.ts#changeEntry': 'Schreibweg',
  'src/core/collection/repo/store.ts#removeEntry': 'Schreibweg',
  'src/core/collection/repo/store.ts#openingContent': 'Inhalt einer Öffnung, jeder Status (Verteilen, Zurücksetzen, Ansicht)',
  'src/core/collection/repo/store.ts#splitEntry': 'Schreibweg (Öffnen, Rundung)',
  'src/core/collection/repo/store.ts#mergeEntries': 'Schreibweg (Rundungszwillinge, Zurücksetzen)',
  'src/core/collection/repo/store.ts#entryRowCount': 'Obergrenze je Konto zählt die Zeilen jedes Status',
  'src/core/exchange/repo/data.ts#exchangeData': 'Export: alle Posten mit Status',
  'src/core/exchange/repo/data.ts#writeRestored': 'Wiederherstellen und Konto-Import schreiben',
  'src/core/exchange/repo/data.ts#removeImportedContent': 'Ersetzen eines Konto-Imports entfernt alle Posten jedes Status',
  'src/core/pricing/repo/values.ts#linkDetails': 'Produkt-Link eines Postens per ID, auch im Archiv',
  'src/core/userdata/instance/catalog-alias.ts#applyCatalogAlias': 'Alias hängt jeden Posten um, gleich welcher Status',
  'src/core/userdata/instance/collection.ts#canRepointOwnProduct': 'Umhängen prüft jeden Posten des Produkts',
  'src/core/userdata/instance/collection.ts#repointEntries': 'Umhängen gilt für jeden Status',
  'src/core/userdata/instance/collection.ts#restoreOwnerEntries': 'Rücknahme gilt für jeden Status',
  'src/core/userdata/instance/collection.ts#revokeSubject': 'Rücknahme prüft jeden Verweis auf das Objekt',
  'src/core/userdata/instance/collection.ts#variantInUse': 'Jeder Posten mit der Variante, auch geöffnet oder verkauft, hält eine ergänzte Variante',
  'src/core/userdata/instance/collection.ts#foreignEntryCount': 'Verweise fremder Konten, auch geöffnete, halten ein Objekt',
  'src/core/userdata/instance/e2e-seed.ts#backdateE2ERestoredOwnership': 'E2E-Testdaten',
  'src/core/userdata/instance/pricing.ts#neededPriceKeys': 'Preise auch für nicht aktive Posten, damit die Öffnung neu verteilen kann',
};

test('every query on collection_entry names the status or is an explicit exception', () => {
  const files = [...globSync('src/**/*.{ts,tsx}'), ...globSync('modules/**/*.{ts,tsx}')].filter(p => !/\.test\.tsx?$/.test(p));
  expect(files.length).toBeGreaterThan(100);
  const found = files.flatMap(p => entryAccesses(readFileSync(p, 'utf8')).map(a => ({ ...a, key: `${p}#${a.name}` })));
  expect(found.filter(a => !a.status && !(a.key in EXCEPTIONS)).map(a => a.key)).toEqual([]);
  expect(found.filter(a => a.status).map(a => a.key)).toEqual(expect.arrayContaining(['src/core/pricing/repo/values.ts#valueEntries', 'src/core/collection/repo/list.ts#rawRows', 'src/core/collection/repo/list.ts#salesSummary']));
  const touching = new Set(found.map(a => a.key));
  expect(Object.keys(EXCEPTIONS).filter(key => !touching.has(key))).toEqual([]);
});

test('gate finds Drizzle and SQL access per declaration, and the status in both', () => {
  expect(entryAccesses("export function a(db) { return db.select().from(collectionEntry).all(); }")).toEqual([{ name: 'a', status: false }]);
  expect(entryAccesses("export function a(db) { return db.select().from(collectionEntry).where(eq(collectionEntry.status, 'active')).all(); }")).toEqual([{ name: 'a', status: true }]);
  expect(entryAccesses("const b = (id) => sql`SELECT 1 FROM ${collectionEntry} e WHERE e.user_id = ${id} AND e.status = 'active'`;")).toEqual([{ name: 'b', status: true }]);
  expect(entryAccesses("function c(db) { return db.prepare('SELECT * FROM collection_entry').all(); }")).toEqual([{ name: 'c', status: false }]);
  expect(entryAccesses("function d(db) { return db.prepare('SELECT * FROM collection_entry WHERE collection_entry.status = ?').all('active'); }")).toEqual([{ name: 'd', status: true }]);
  // Typen, Kommentare und bloße Tabellennamen sind keine Abfrage.
  expect(entryAccesses("type E = typeof collectionEntry.$inferSelect; function f(x: typeof collectionEntry.$inferInsert) { return ['collection_entry'].includes(x as never); } // FROM collection_entry")).toEqual([]);
});
