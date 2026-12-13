import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
export const addonState = sqliteTable('addon_state', {
  addonId: text('addon_id').primaryKey(), enabled: integer('enabled', { mode: 'boolean' }).notNull().default(false),
  migratedVersion: text('migrated_version'),
});
