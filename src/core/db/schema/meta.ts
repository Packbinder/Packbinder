import { sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const instanceMeta = sqliteTable('instance_meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});
