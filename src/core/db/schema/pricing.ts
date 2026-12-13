import { sql } from 'drizzle-orm';
import { check, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { user } from './auth';
import type { PriceHint } from '../../pricing/import';
export const priceFetch = sqliteTable('price_fetch', {
  source: text('source').notNull(), gameId: text('game_id').notNull(), day: text('day').notNull(), attemptedAt: text('attempted_at').notNull(),
  status: text('status', { enum: ['ok', 'error', 'off'] }).notNull(), error: text('error'), dataCreatedAt: text('data_created_at'),
  lastAttemptedAt: text('last_attempted_at'), lastError: text('last_error'),
}, t => [primaryKey({ columns: [t.source, t.gameId, t.day] })]);
export const pricePoint = sqliteTable('price_point', {
  source: text('source').notNull(), externalId: text('external_id').notNull(), field: text('field').notNull(), currency: text('currency').notNull(), day: text('day').notNull(), valueMinor: integer('value_minor').notNull(),
}, t => [primaryKey({ columns: [t.source, t.externalId, t.field, t.day] })]);

export type SnapshotSource = { market_minor: number; pieces: number; purchase_minor: number; pieces_without_purchase: number };
/**
 * Anteil einer weiteren Währung am Tagesstand (Spec Preise §7.5): aufgebaut wie die EUR-Spalten der Zeile (die bleiben der EUR-Anteil,
 * alte Stände gelten so als EUR). Kaufpreis-Ersatz, Einstand und Stücke ohne Wert je Kaufpreiswährung; `sources` nur Quellen dieser Währung.
 */
export type SnapshotCurrency = { purchase_fallback_minor: number; cost_minor: number; cost_pieces: number; pieces_without_value: number;
  sources: Record<string, SnapshotSource>; price_day: string | null; hint: PriceHint[] };
export const collectionSnapshot = sqliteTable('collection_snapshot', {
  userId: text('user_id').notNull().references(() => user.id), day: text('day').notNull(), gameId: text('game_id').notNull(), kind: text('kind', { enum: ['card', 'sealed'] }).notNull(),
  purchaseFallbackMinor: integer('purchase_fallback_minor').notNull(), costMinor: integer('cost_minor').notNull(), pieces: integer('pieces').notNull(), piecesWithoutValue: integer('pieces_without_value').notNull(),
  // Stücke mit bekanntem Kaufpreis (geschenkt = 0 zählt mit); `null` in Ständen vor der Spalte: unbekannt.
  costPieces: integer('cost_pieces'),
  sources: text('sources', { mode: 'json' }).$type<Record<string, SnapshotSource>>().notNull(), priceDay: text('price_day'),
  recordedAt: text('recorded_at').notNull(), origin: text('origin', { enum: ['job', 'restored'] }).notNull(), timezone: text('timezone').notNull(), hint: text('hint', { mode: 'json' }).$type<PriceHint[]>().notNull(),
  // Weitere Währungen außer EUR (z. B. `{ USD: … }`); `null` in Ständen vor Teil 4 und ohne weitere Währung.
  currencies: text('currencies', { mode: 'json' }).$type<Record<string, SnapshotCurrency>>(),
}, t => [primaryKey({ columns: [t.userId, t.day, t.gameId, t.kind] })]);
// Währungen des Kontos (Spec Preise §7.7), geordnet: die erste ist die Hauptwährung neuer Posten. Ohne Zeile gilt die Vorbelegung nach Land.
export const accountCurrency = sqliteTable('account_currency', {
  userId: text('user_id').primaryKey().references(() => user.id),
  currencies: text('currencies', { mode: 'json' }).$type<string[]>().notNull(),
}, t => [check('account_currency_list', sql`json_valid(${t.currencies}) AND json_type(${t.currencies}) = 'array' AND json_array_length(${t.currencies}) BETWEEN 1 AND 4`)]);
// Abschlag je Zustand und Sprache (Spec Abschlag §3): Prozent des Marktwerts, je Konto; ohne Zeile 100. Der Schalter steht in `user_preference`.
export const accountValueRule = sqliteTable('account_value_rule', {
  userId: text('user_id').notNull().references(() => user.id), kind: text('kind', { enum: ['condition', 'language'] }).notNull(), key: text('key').notNull(), percent: integer('percent').notNull(),
}, t => [primaryKey({ columns: [t.userId, t.kind, t.key] }),
  check('account_value_rule_kind', sql`${t.kind} IN ('condition', 'language')`),
  check('account_value_rule_percent', sql`${t.percent} BETWEEN 0 AND 100`)]);
