import type { ItemDescriptor } from '../../exchange/format';
import type { ImportManifest } from '../../exchange/import-manifest';
import { sql } from 'drizzle-orm';
import { type AnySQLiteColumn, check, index, integer, primaryKey, sqliteTable, text, unique, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { user } from './auth';
import { catalogItem, catalogSet } from './catalog';

export type SourceRef = { source: string; url?: string; externalId?: string; evidence: 'none' | 'ambiguous' | 'unique' };
export const collectionFolder = sqliteTable('collection_folder', {
  id: text('id').primaryKey(), userId: text('user_id').notNull().references(() => user.id),
  name: text('name').notNull(), nameKey: text('name_key').notNull(), createdAt: text('created_at').notNull(),
}, t => [unique().on(t.userId, t.nameKey)]);
export const ownProduct = sqliteTable('own_product', {
  id: text('id').primaryKey(), userId: text('user_id').notNull().references(() => user.id),
  gameId: text('game_id').notNull(), kind: text('kind', { enum: ['card', 'sealed'] }).notNull(),
  name: text('name').notNull(), category: text('category'), languages: text('languages', { mode: 'json' }).$type<string[]>().notNull(),
  editionNote: text('edition_note'), releaseDate: text('release_date'), setId: text('set_id').references(() => catalogSet.id, { onUpdate: 'cascade' }),
  number: text('number'), rarity: text('rarity'), variants: text('variants', { mode: 'json' }).$type<string[]>().notNull(),
  restoredItem: text('restored_item', { mode: 'json' }).$type<ItemDescriptor>(),
  sourceRef: text('source_ref', { mode: 'json' }).$type<SourceRef>(),
  state: text('state', { enum: ['private', 'public', 'merged'] }).notNull().default('private'),
  promotedItemId: text('promoted_item_id').references(() => catalogItem.id, { onUpdate: 'cascade' }), createdAt: text('created_at').notNull(),
  // Vom Admin abgelehnt (Plan M5 C2): bleibt privat beim Eigentümer und erscheint in keiner Prüfliste mehr.
  rejectedAt: text('rejected_at'),
  // Zurückgehalten (Spec Umzug §2.2): importierte eigene Produkte erscheinen in keiner Prüfliste und werden weder bestätigt noch
  // befördert, bis der Eigentümer sie zur Prüfung gibt (`releaseOwnProduct`).
  reviewHeldAt: text('review_held_at'),
}, t => [index('own_product_owner').on(t.userId)]);
export const collectionEntry = sqliteTable('collection_entry', {
  id: text('id').primaryKey(), userId: text('user_id').notNull().references(() => user.id),
  itemId: text('item_id').references(() => catalogItem.id, { onUpdate: 'cascade' }),
  ownProductId: text('own_product_id').references(() => ownProduct.id),
  viaOwnProductId: text('via_own_product_id').references(() => ownProduct.id, { onDelete: 'set null' }),
  quantity: integer('quantity').notNull(), language: text('language').notNull(), variant: text('variant'), condition: text('condition').notNull(),
  purchaseMinor: integer('purchase_minor'), purchaseCurrency: text('purchase_currency').notNull().default('EUR'), purchaseDate: text('purchase_date'),
  folderId: text('folder_id').references(() => collectionFolder.id, { onDelete: 'set null' }), note: text('note').notNull().default(''),
  createdAt: text('created_at').notNull(), updatedAt: text('updated_at').notNull(),
  // Besitzbeginn dieser (Objekt, Variante) für das Konto (Spec Preise §2): Anlage, Wechsel von Objekt oder Variante,
  // Wiederherstellen; nie aus einer Exportdatei. Ab ihm sieht das Konto bei Hobby und Sammler Verlauf.
  ownedSince: text('owned_since').notNull().$defaultFn(() => new Date().toISOString()),
  // Status (Spec Öffnen §1): nur `active` zählt in Wert, Einstand, Tagesstand, Katalog, Prüfen und Suche; `opened` nur Sealed. `status_at`
  // ist das Datum des Wechsels (JJJJ-MM-TT), bei `ordered` das Bestelldatum (Spec Bestellt §2: gekauft, aber noch nicht da).
  status: text('status', { enum: ['active', 'opened', 'sold', 'ordered'] }).notNull().default('active'), statusAt: text('status_at'),
  // Herkunft (Spec Öffnen §2/§3): die Öffnung, aus der dieser Posten stammt; derselbe Nutzer, Sealed, `opened`, kein Zyklus.
  openedFromEntryId: text('opened_from_entry_id').references((): AnySQLiteColumn => collectionEntry.id, { onDelete: 'set null' }),
  // Kaufpreis von Hand gesetzt: die Öffnung verteilt ihn nicht neu, sondern zieht ihn ab (Spec Öffnen §2).
  purchaseManual: integer('purchase_manual', { mode: 'boolean' }).notNull().default(false),
  // Verkauf (Spec Verkaufen §1): Stückpreis brutto, Währung, Gebühren für die verkauften Stück und Plattform; nur bei `sold`, sonst leer.
  // Leerer Preis heißt unbekannt (etwa importierte Verkäufe), nie 0.
  saleMinor: integer('sale_minor'), saleCurrency: text('sale_currency'), saleFeesMinor: integer('sale_fees_minor'), salePlatform: text('sale_platform'),
  // Grading (Spec Grading §1), nur Karten: Firma und Note nur zusammen, Zertifikat nur mit Firma; leer heißt roh.
  gradeCompany: text('grade_company'), gradeLabel: text('grade_label'), gradeCert: text('grade_cert'),
}, t => [index('collection_entry_owner_item').on(t.userId, t.itemId), index('collection_entry_opened_from').on(t.openedFromEntryId),
  check('collection_entry_status', sql`${t.status} IN ('active', 'opened', 'sold', 'ordered')`),
  check('collection_entry_origin', sql`${t.openedFromEntryId} IS NULL OR ${t.openedFromEntryId} <> ${t.id}`),
  check('collection_entry_ordered', sql`${t.status} <> 'ordered' OR ${t.openedFromEntryId} IS NULL`),
  check('collection_entry_grade', sql`(${t.gradeCompany} IS NULL) = (${t.gradeLabel} IS NULL) AND (${t.gradeCert} IS NULL OR ${t.gradeCompany} IS NOT NULL)`),
  check('collection_entry_reference', sql`(${t.itemId} IS NULL) <> (${t.ownProductId} IS NULL)`),
  check('collection_entry_quantity', sql`${t.quantity} BETWEEN 1 AND 10000`),
  check('collection_entry_purchase', sql`${t.purchaseMinor} IS NULL OR ${t.purchaseMinor} BETWEEN 0 AND 10000000`),
  check('collection_entry_sale', sql`(${t.saleMinor} IS NULL OR ${t.saleMinor} BETWEEN 0 AND 10000000) AND (${t.saleFeesMinor} IS NULL OR ${t.saleFeesMinor} BETWEEN 0 AND 10000000) AND (${t.status} = 'sold' OR (${t.saleMinor} IS NULL AND ${t.saleCurrency} IS NULL AND ${t.saleFeesMinor} IS NULL AND ${t.salePlatform} IS NULL))`)]);
export const catalogConfirmation = sqliteTable('catalog_confirmation', {
  id: text('id').primaryKey(), userId: text('user_id').notNull().references(() => user.id),
  subjectKind: text('subject_kind', { enum: ['own_product', 'candidate', 'correction'] }).notNull(), subjectId: text('subject_id').notNull(),
  createdAt: text('created_at').notNull(), revokedAt: text('revoked_at'),
}, t => [unique().on(t.userId, t.subjectKind, t.subjectId)]);
export const catalogLink = sqliteTable('catalog_link', {
  itemId: text('item_id').notNull().references(() => catalogItem.id, { onUpdate: 'cascade' }), source: text('source').notNull(), path: text('path').notNull(), learnedAt: text('learned_at').notNull(),
}, t => [primaryKey({ columns: [t.itemId, t.source] })]);
export const accountRate = sqliteTable('account_rate', {
  userId: text('user_id').notNull().references(() => user.id), kind: text('kind', { enum: ['entry', 'product', 'confirm', 'photo', 'correction'] }).notNull(), window: text('window').notNull(), count: integer('count').notNull(),
}, t => [primaryKey({ columns: [t.userId, t.kind, t.window] })]);
export const accountState = sqliteTable('account_state', {
  userId: text('user_id').primaryKey().references(() => user.id), restoredExportId: text('restored_export_id'),
  // Manifest des letzten Konto-Imports (Plan Öffnen B2): je importierter Zeile Tabelle, ID und Prüfsumme; `--replace-import` ersetzt
  // nur, wenn der Bestand genau ihm entspricht. Ältere Importe haben keins (`null`).
  importManifest: text('import_manifest', { mode: 'json' }).$type<ImportManifest>(),
});
// Liste „Zu klären“ (Nachtrag Abgleich §2): Zeilen eines Konto-Imports, die der Import nicht übernehmen konnte, mit Grund und den
// Angaben aus dem Export (Sprache, Variante, Zustand schon übersetzt, `null` wenn nicht übersetzbar). Teil des Import-Manifests;
// Zuordnen legt einen Posten an und entfernt die Zeile. `item_id`: schon gefundenes Katalog-Objekt (etwa bei Sprache wählen).
export const importPending = sqliteTable('import_pending', {
  id: text('id').primaryKey(), userId: text('user_id').notNull().references(() => user.id),
  reason: text('reason').notNull(), kind: text('kind', { enum: ['card', 'sealed'] }).notNull(), gameId: text('game_id'),
  name: text('name').notNull(), setName: text('set_name'), number: text('number'), category: text('category'),
  variant: text('variant'), language: text('language'), condition: text('condition'), quantity: integer('quantity').notNull(),
  purchaseMinor: integer('purchase_minor'), purchaseCurrency: text('purchase_currency').notNull().default('EUR'), purchaseDate: text('purchase_date'),
  folderId: text('folder_id').references(() => collectionFolder.id, { onDelete: 'set null' }), note: text('note').notNull().default(''),
  status: text('status', { enum: ['active', 'opened', 'sold', 'ordered'] }).notNull().default('active'), statusAt: text('status_at'),
  openedFromEntryId: text('opened_from_entry_id').references(() => collectionEntry.id, { onDelete: 'set null' }),
  itemId: text('item_id').references(() => catalogItem.id, { onUpdate: 'cascade' }), createdAt: text('created_at').notNull(),
  // Grading (Spec Grading §4): kommt aus dem CSV-Import und geht beim Zuordnen an den Posten.
  gradeCompany: text('grade_company'), gradeLabel: text('grade_label'), gradeCert: text('grade_cert'),
  // Druck aus einer fremden Datei ohne Abbildung im Modul (Spec Fremd-Import §2): Beim Zuordnen ist die Variante dann ausdrücklich zu wählen.
  variantHint: text('variant_hint'),
}, t => [index('import_pending_owner').on(t.userId),
  check('import_pending_status', sql`${t.status} IN ('active', 'opened', 'sold', 'ordered')`),
  check('import_pending_quantity', sql`${t.quantity} >= 0`),
  check('import_pending_purchase', sql`${t.purchaseMinor} IS NULL OR ${t.purchaseMinor} BETWEEN 0 AND 10000000`)]);
// Bestellungen in „Zu klären“ (Spec Bestellungen §2): verarbeitete Kennungen eines Bestell-Imports je Konto. Ein späterer Lauf überspringt
// jede Kennung, auch wenn die Zeile inzwischen zugeordnet oder verworfen ist. Nutzerdaten, Abschnitt `orderImportKeys` im Export.
export const orderImportKey = sqliteTable('order_import_key', {
  userId: text('user_id').notNull().references(() => user.id), key: text('key').notNull(), createdAt: text('created_at').notNull(),
}, t => [primaryKey({ columns: [t.userId, t.key] })]);
// Eigenes Foto eines Postens (Spec Bilder B4): Datei `DATA_DIR/images/user/<userId>/<entryId>.webp`, hier nur Verweis und Hash.
export const entryPhoto = sqliteTable('entry_photo', {
  entryId: text('entry_id').primaryKey().references(() => collectionEntry.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => user.id), hash: text('hash').notNull(), bytes: integer('bytes').notNull(), createdAt: text('created_at').notNull(),
}, t => [index('entry_photo_owner').on(t.userId)]);
// ID-Abbildung nach dem Wiederherstellen (Spec Bilder B4): alte Posten-ID aus der Datei → neue, solange ihr Foto offen ist.
export const photoRestore = sqliteTable('photo_restore', {
  userId: text('user_id').notNull().references(() => user.id), oldEntryId: text('old_entry_id').notNull(),
  newEntryId: text('new_entry_id').notNull().references(() => collectionEntry.id, { onDelete: 'cascade' }), createdAt: text('created_at').notNull(),
}, t => [primaryKey({ columns: [t.userId, t.oldEntryId] })]);
// Antrag auf Freigabe eines eigenen Fotos als Katalogbild (Spec Bilder B1d (1)): Nutzerdaten bis zur Bestätigung durch ein anderes
// Konto; die Kopie `file` unter `images/shared/` ist die feste Version, die bestätigt wird.
export const photoRelease = sqliteTable('photo_release', {
  id: text('id').primaryKey(), userId: text('user_id').notNull().references(() => user.id),
  itemId: text('item_id').notNull().references(() => catalogItem.id, { onUpdate: 'cascade' }),
  hash: text('hash').notNull(), file: text('file').notNull(), createdAt: text('created_at').notNull(),
}, t => [unique().on(t.userId, t.itemId), index('photo_release_item').on(t.itemId)]);
// Wunschliste (Spec Wunschliste §1): nur Katalogobjekte; `NULL` bei Variante und Sprache heißt „egal“ und zählt im Index als eigener Wert.
export const wishlistItem = sqliteTable('wishlist_item', {
  id: text('id').primaryKey(), userId: text('user_id').notNull().references(() => user.id),
  itemId: text('item_id').notNull().references(() => catalogItem.id, { onUpdate: 'cascade', onDelete: 'cascade' }),
  variant: text('variant'), language: text('language'), note: text('note'), createdAt: text('created_at').notNull(),
  // Zielpreis (Spec Preis-Hinweise §2): nur zusammen; die Währung bleibt auch, wenn das Konto sie später nicht mehr führt.
  targetMinor: integer('target_minor'), targetCurrency: text('target_currency'),
}, t => [uniqueIndex('wishlist_item_unique').on(t.userId, t.itemId, sql`coalesce(${t.variant}, '')`, sql`coalesce(${t.language}, '')`), index('wishlist_item_item').on(t.itemId),
  check('wishlist_item_target', sql`(${t.targetMinor} IS NULL) = (${t.targetCurrency} IS NULL) AND (${t.targetMinor} IS NULL OR ${t.targetMinor} BETWEEN 1 AND 10000000)`)]);
// Vorschlag einer Katalogkorrektur (Spec Katalog korrigieren §3.1): Nutzerdaten bis zur Bestätigung, nicht im Export (gilt nur in dieser Instanz).
// Je Konto, Objekt und Feld höchstens ein offener; `needs_admin_at`: bestätigt, aber die Nummer ist belegt, nur der Admin verwirft.
export const catalogCorrectionProposal = sqliteTable('catalog_correction_proposal', {
  id: text('id').primaryKey(), userId: text('user_id').notNull().references(() => user.id),
  itemId: text('item_id').notNull().references(() => catalogItem.id, { onUpdate: 'cascade', onDelete: 'cascade' }),
  field: text('field').notNull(), value: text('value').notNull(), note: text('note'), createdAt: text('created_at').notNull(), needsAdminAt: text('needs_admin_at'),
}, t => [unique().on(t.userId, t.itemId, t.field), index('catalog_correction_proposal_item').on(t.itemId)]);
