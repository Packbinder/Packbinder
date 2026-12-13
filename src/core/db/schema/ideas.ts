import { sql } from 'drizzle-orm';
import { check, index, primaryKey, sqliteTable, text, type AnySQLiteColumn } from 'drizzle-orm/sqlite-core';
import { user } from './auth';

// Ideen und Abstimmung (Spec Umzug §4, Plan I1). `idea` ist Instanzdatum ohne Urheber: freigegebene Ideen bleiben stehen,
// wenn ein Konto gelöscht wird. Wer etwas vorgeschlagen oder gestimmt hat, steht ausschließlich in den Nutzertabellen
// `idea_proposal` und `idea_vote`. Je Sprache Titel und Text; fehlt der Titel einer Sprache, fehlt die Sprache.
export const idea = sqliteTable('idea', {
  id: text('id').primaryKey(),
  titleDe: text('title_de'), titleEn: text('title_en'), bodyDe: text('body_de'), bodyEn: text('body_en'),
  topics: text('topics', { mode: 'json' }).$type<import('../../ideas/topics').IdeaTopic[]>().notNull().default([]),
  status: text('status', { enum: ['open', 'planned', 'done'] }).notNull().default('open'),
  // Zusammengelegt: die Idee ist nicht mehr sichtbar, ihre Stimmen liegen beim Ziel.
  mergedIntoId: text('merged_into_id').references((): AnySQLiteColumn => idea.id),
  createdAt: text('created_at').notNull(), updatedAt: text('updated_at').notNull(),
}, t => [
  check('idea_status', sql`${t.status} IN ('open', 'planned', 'done')`),
  check('idea_title', sql`${t.titleDe} IS NOT NULL OR ${t.titleEn} IS NOT NULL`),
  index('idea_merged').on(t.mergedIntoId),
]);
// Vorschlag eines Kontos in dessen Sprache; nach der Freigabe zeigt `idea_id` auf die Idee (Urheber nur für das eigene Konto).
export const ideaProposal = sqliteTable('idea_proposal', {
  id: text('id').primaryKey(), userId: text('user_id').notNull().references(() => user.id),
  locale: text('locale', { enum: ['de', 'en'] }).notNull(), title: text('title').notNull(), body: text('body').notNull(),
  state: text('state', { enum: ['pending', 'approved', 'rejected'] }).notNull().default('pending'),
  ideaId: text('idea_id').references(() => idea.id),
  createdAt: text('created_at').notNull(), decidedAt: text('decided_at'),
}, t => [
  check('idea_proposal_locale', sql`${t.locale} IN ('de', 'en')`),
  check('idea_proposal_state', sql`${t.state} IN ('pending', 'approved', 'rejected')`),
  index('idea_proposal_owner').on(t.userId, t.createdAt),
  index('idea_proposal_state').on(t.state),
]);
// Eine Stimme je Konto und Idee.
export const ideaVote = sqliteTable('idea_vote', {
  userId: text('user_id').notNull().references(() => user.id),
  ideaId: text('idea_id').notNull().references(() => idea.id),
  createdAt: text('created_at').notNull(),
}, t => [primaryKey({ columns: [t.userId, t.ideaId] }), index('idea_vote_idea').on(t.ideaId)]);
