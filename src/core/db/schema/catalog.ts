import { sql } from 'drizzle-orm';
import { integer, primaryKey, sqliteTable, text, unique, uniqueIndex, index, check } from 'drizzle-orm/sqlite-core';

export const catalogGame = sqliteTable('catalog_game', {
  id: text('id').primaryKey(), kind: text('kind', { enum: ['full', 'sealed'] }).notNull(),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(false),
  lastSyncAt: text('last_sync_at'), updatedAt: text('updated_at').notNull(),
});
export const catalogSet = sqliteTable('catalog_set', {
  id: text('id').primaryKey(), gameId: text('game_id').notNull().references(() => catalogGame.id),
  code: text('code').notNull(), slug: text('slug').notNull(), nameEn: text('name_en').notNull(), nameDe: text('name_de'),
  releaseDate: text('release_date'), fieldOrigin: text('field_origin', { mode: 'json' }).$type<Record<string, string>>().notNull().default({}), createdAt: text('created_at').notNull(), updatedAt: text('updated_at').notNull(),
}, t => [unique().on(t.gameId, t.code)]);
export const catalogSetKey = sqliteTable('catalog_set_key', {
  setId: text('set_id').notNull().references(() => catalogSet.id, { onUpdate: 'cascade' }), source: text('source').notNull(), externalId: text('external_id').notNull(),
}, t => [primaryKey({ columns: [t.setId, t.source, t.externalId] }), unique().on(t.source, t.externalId)]);
export const catalogSetImport = sqliteTable('catalog_set_import', {
  setId: text('set_id').primaryKey().references(() => catalogSet.id, { onUpdate: 'cascade' }), status: text('status', { enum: ['partial', 'complete'] }).notNull(),
  itemCount: integer('item_count').notNull().default(0), detailHash: text('detail_hash'), detailsAt: text('details_at'),
  // Stand der Kartendaten (`CATALOG_DETAILS_VERSION`); ältere Sets gelten dem Loader als unvollständig (Spec Bilder B1b: Nachladen).
  detailsVersion: integer('details_version').notNull().default(0),
});
export const catalogItem = sqliteTable('catalog_item', {
  id: text('id').primaryKey(), gameId: text('game_id').notNull().references(() => catalogGame.id),
  kind: text('kind', { enum: ['card', 'sealed'] }).notNull(), setId: text('set_id').references(() => catalogSet.id, { onUpdate: 'cascade' }),
  number: text('number'), numberKey: text('number_key'), slug: text('slug').notNull(), nameEn: text('name_en').notNull(), nameDe: text('name_de'),
  nameSearch: text('name_search').notNull(), rarity: text('rarity'), variants: text('variants', { mode: 'json' }).$type<string[]>(),
  category: text('category'), languages: text('languages', { mode: 'json' }).$type<string[]>(), editionNote: text('edition_note'),
  releaseDate: text('release_date'), status: text('status', { enum: ['active', 'retired'] }).notNull().default('active'),
  // Bildverweis der Quelle in `field_origin.imageRef` (Spec Bilder B1b); die URL baut nur das Quellen-Modul.
  imageRef: text('image_ref'),
  fieldOrigin: text('field_origin', { mode: 'json' }).$type<Record<string, string>>().notNull(),
  createdAt: text('created_at').notNull(), updatedAt: text('updated_at').notNull(),
}, t => [uniqueIndex('catalog_print_identity').on(t.gameId, t.setId, t.numberKey).where(sql`kind = 'card' AND status = 'active'`),
  index('catalog_print_lookup').on(t.gameId, t.setId, t.numberKey).where(sql`kind = 'card'`),
  index('catalog_name_search').on(t.gameId, t.nameSearch),
  check('catalog_card_identity_required', sql`${t.kind} <> 'card' OR (${t.setId} IS NOT NULL AND ${t.numberKey} IS NOT NULL AND length(trim(${t.numberKey})) > 0)`)]);
export const catalogSourceKey = sqliteTable('catalog_source_key', {
  itemId: text('item_id').notNull().references(() => catalogItem.id, { onUpdate: 'cascade' }), source: text('source').notNull(), externalId: text('external_id').notNull(),
}, t => [primaryKey({ columns: [t.itemId, t.source, t.externalId] }), unique().on(t.source, t.externalId)]);
export const catalogPriceKey = sqliteTable('catalog_price_key', {
  itemId: text('item_id').notNull().references(() => catalogItem.id, { onUpdate: 'cascade' }), variant: text('variant').notNull(), source: text('source').notNull(),
  externalId: text('external_id').notNull(), field: text('field').notNull(),
  // Suche nach Schlüssel (Mehrdeutigkeit bei Quellen mit `exclusivePriceKeys`, Spec Preise §7.3).
}, t => [primaryKey({ columns: [t.itemId, t.variant, t.source, t.field] }), index('catalog_price_key_lookup').on(t.source, t.externalId, t.field)]);
export const catalogAlias = sqliteTable('catalog_alias', {
  oldId: text('old_id').primaryKey(), newId: text('new_id').notNull().references(() => catalogItem.id, { onUpdate: 'cascade' }), reason: text('reason').notNull(), createdAt: text('created_at').notNull(),
});
export const catalogCandidate = sqliteTable('catalog_candidate', {
  id: text('id').primaryKey(), gameId: text('game_id').notNull().references(() => catalogGame.id), kind: text('kind').notNull(),
  record: text('record', { mode: 'json' }).$type<unknown>().notNull(), recordHash: text('record_hash').notNull(), reason: text('reason').notNull(),
  status: text('status', { enum: ['open', 'approved', 'rejected'] }).notNull().default('open'), createdAt: text('created_at').notNull(), decidedAt: text('decided_at'),
  itemId: text('item_id').references(() => catalogItem.id, { onUpdate: 'cascade' }),
}, t => [unique().on(t.gameId, t.recordHash)]);

export const catalogSetAlias = sqliteTable('catalog_set_alias', {
  oldId: text('old_id').primaryKey(), newId: text('new_id').notNull().references(() => catalogSet.id, { onUpdate: 'cascade' }), reason: text('reason').notNull(), createdAt: text('created_at').notNull(),
});
export const catalogPackageKey = sqliteTable('catalog_package_key', {
  keyspace: text('keyspace', { enum: ['set', 'item'] }).notNull(), source: text('source').notNull(), externalId: text('external_id').notNull(),
  packageId: text('package_id').notNull(), status: text('status', { enum: ['active', 'former'] }).notNull(), gameId: text('game_id').notNull(), version: text('version').notNull(),
}, t => [primaryKey({ columns: [t.keyspace, t.source, t.externalId] })]);
export const catalogPackageRevocation = sqliteTable('catalog_package_revocation', {
  keyspace: text('keyspace', { enum: ['set', 'item'] }).notNull(), source: text('source').notNull(), externalId: text('external_id').notNull(),
  wrongId: text('wrong_id').notNull(), gameId: text('game_id').notNull(), version: text('version').notNull(),
}, t => [primaryKey({ columns: [t.keyspace, t.source, t.externalId, t.wrongId] })]);
export const catalogPackageState = sqliteTable('catalog_package_state', {
  gameId: text('game_id').primaryKey(), format: text('format').notNull(), version: text('version').notNull(),
  status: text('status', { enum: ['importing', 'complete'] }).notNull(), startedAt: text('started_at').notNull(), finishedAt: text('finished_at'),
});
export const catalogPackageConflict = sqliteTable('catalog_package_conflict', {
  id: text('id').primaryKey(), gameId: text('game_id').notNull(), packageId: text('package_id').notNull(), reason: text('reason').notNull(),
  detail: text('detail', { mode: 'json' }).$type<unknown>().notNull(), version: text('version').notNull(), firstSeen: text('first_seen').notNull(), lastSeen: text('last_seen').notNull(), resolvedAt: text('resolved_at'),
});
// Freigegebenes Nutzerfoto als Katalogbild (Spec Bilder B1d (1)): Instanzdaten ohne Urheber, eine feste Version (Hash) je Objekt.
export const catalogSharedPhoto = sqliteTable('catalog_shared_photo', {
  itemId: text('item_id').primaryKey().references(() => catalogItem.id, { onUpdate: 'cascade' }),
  hash: text('hash').notNull(), file: text('file').notNull(), confirmedAt: text('confirmed_at').notNull(),
});
// Bestätigte Korrektur eines Katalogfeldes (Spec Katalog korrigieren §6): Instanzdaten ohne Urheber, je Objekt und Feld höchstens eine.
// `field`: `nameEn`, `nameDe`, `number`, `rarity` oder `variant:<id>` (Wert `true`). `source_value`/`source_origin`: Wert und Herkunft, die
// ohne Korrektur im Katalog stünden (Quellbasis), nachgeführt bei jedem Abgleich; die Rücknahme stellt sie her.
export const catalogCorrection = sqliteTable('catalog_correction', {
  itemId: text('item_id').notNull().references(() => catalogItem.id, { onUpdate: 'cascade' }), field: text('field').notNull(),
  value: text('value').notNull(), sourceValue: text('source_value'), sourceOrigin: text('source_origin'), acceptedAt: text('accepted_at').notNull(),
}, t => [primaryKey({ columns: [t.itemId, t.field] })]);
// Produktcache einer Bildquelle (Spec Bilder B1d (2)): Produkte mit Bild je Spiel, Name normiert und Gruppe für die Zuordnung.
export const sourceProduct = sqliteTable('source_product', {
  source: text('source').notNull(), gameId: text('game_id').notNull(), externalId: text('external_id').notNull(), imageRef: text('image_ref').notNull(),
  nameKey: text('name_key').notNull(), groupId: text('group_id').notNull(), groupName: text('group_name'), groupCode: text('group_code'), fetchedAt: text('fetched_at').notNull(),
}, t => [primaryKey({ columns: [t.source, t.gameId, t.externalId] }), index('source_product_name').on(t.source, t.gameId, t.nameKey)]);
export const sourceProductGroup = sqliteTable('source_product_group', {
  source: text('source').notNull(), gameId: text('game_id').notNull(), groupId: text('group_id').notNull(), fetchedAt: text('fetched_at').notNull(),
}, t => [primaryKey({ columns: [t.source, t.gameId, t.groupId] })]);
