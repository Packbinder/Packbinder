import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const jobRun = sqliteTable('job_run', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  jobId: text('job_id').notNull(),
  startedAt: text('started_at').notNull(),
  finishedAt: text('finished_at'),
  status: text('status', { enum: ['running', 'ok', 'error'] }).notNull(),
  message: text('message'),
});
