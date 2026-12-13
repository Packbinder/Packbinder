import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { user } from './auth';

// Eigene Themes je Konto (Plan M5d, Spec §4.3). `data` ist das geprüfte, normalisierte Theme; `kind = 'custom'` ist
// „Eigene Farben“, höchstens eines je Konto.
export const userTheme = sqliteTable('user_theme', {
  id: text('id').primaryKey(), userId: text('user_id').notNull().references(() => user.id),
  kind: text('kind', { enum: ['file', 'custom'] }).notNull(), data: text('data').notNull(),
  createdAt: text('created_at').notNull(), updatedAt: text('updated_at').notNull(),
}, t => [index('user_theme_owner').on(t.userId), uniqueIndex('user_theme_custom').on(t.userId).where(sql`${t.kind} = 'custom'`)]);
// `theme_id` ist die ID eines mitgelieferten Themes oder die `user_theme.id` eines eigenen; `null` = Standard der Instanz.
export const userPreference = sqliteTable('user_preference', {
  userId: text('user_id').primaryKey().references(() => user.id), themeId: text('theme_id'),
  mode: text('mode', { enum: ['light', 'dark', 'system'] }).notNull().default('system'),
  // Abschlag je Zustand und Sprache eingeschaltet (Spec Abschlag §3); die Prozente stehen in `account_value_rule`.
  valueRulesOn: integer('value_rules_on', { mode: 'boolean' }).notNull().default(false),
  // Preis-Hinweise am Bestand (Spec Preis-Hinweise §1): Standard aus; Prozent und Mindestbewegung je Stück, in Minor, gilt je Währung gleich.
  priceAlertsOn: integer('price_alerts_on', { mode: 'boolean' }).notNull().default(false),
  priceAlertPercent: integer('price_alert_percent').notNull().default(20), priceAlertMinMinor: integer('price_alert_min_minor').notNull().default(100),
  // Monatsbericht per Mail (Spec Monatsbericht §2.1): Standard aus; `monthly_report_last` ist der zuletzt erledigte Monat (JJJJ-MM) oder `null`.
  monthlyReportOn: integer('monthly_report_on', { mode: 'boolean' }).notNull().default(false), monthlyReportLast: text('monthly_report_last'),
}, t => [check('user_preference_mode', sql`${t.mode} IN ('light', 'dark', 'system')`),
  check('user_preference_price_alerts', sql`${t.priceAlertPercent} BETWEEN 5 AND 500 AND ${t.priceAlertMinMinor} BETWEEN 1 AND 10000000`)]);
// Abmeldelink des Monatsberichts (Spec Monatsbericht §2.1): höchstens einer je Konto, nur der SHA-256 des Zufallswerts, gültig bis benutzt oder ersetzt.
export const monthlyReportToken = sqliteTable('monthly_report_token', {
  userId: text('user_id').primaryKey().references(() => user.id), tokenHash: text('token_hash').notNull(), createdAt: text('created_at').notNull(),
}, t => [uniqueIndex('monthly_report_token_hash').on(t.tokenHash)]);
