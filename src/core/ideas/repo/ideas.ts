import { and, asc, count, eq, gt, sql } from 'drizzle-orm';
import { ulid } from 'ulidx';
import type { UserContext } from '../../auth/types';
import { getRuntime } from '../../runtime';
import { user } from '../../db/schema/auth';
import { ideaProposal, ideaVote } from '../../db/schema/ideas';

// Eigene Stimmen und Vorschläge eines Kontos (Spec Umzug §4). Alles, was mehrere Konten zusammenfasst (Stimmenzahlen,
// offene Vorschläge für den Admin), liegt in der Instanz-Schicht `src/core/userdata/instance/ideas.ts` und gibt nie
// eine Konto-ID heraus.
export type OwnProposalRow = Omit<typeof ideaProposal.$inferSelect, 'userId'>;
export type ProposalInsert = Omit<OwnProposalRow, 'id'>;
const database = (ctx: UserContext) => ctx.db ?? getRuntime().db;

export function ownVotes(ctx: UserContext): { ideaId: string; createdAt: string }[] {
  return database(ctx).select({ ideaId: ideaVote.ideaId, createdAt: ideaVote.createdAt }).from(ideaVote).where(eq(ideaVote.userId, ctx.userId)).orderBy(asc(ideaVote.ideaId)).all();
}
export function insertVote(ctx: UserContext, ideaId: string, createdAt = new Date().toISOString()): void {
  database(ctx).insert(ideaVote).values({ userId: ctx.userId, ideaId, createdAt }).onConflictDoNothing().run();
}
export function deleteVote(ctx: UserContext, ideaId: string): boolean {
  return database(ctx).delete(ideaVote).where(and(eq(ideaVote.userId, ctx.userId), eq(ideaVote.ideaId, ideaId))).run().changes > 0;
}
export function ownProposalRows(ctx: UserContext): OwnProposalRow[] {
  const p = ideaProposal;
  return database(ctx).select({ id: p.id, locale: p.locale, title: p.title, body: p.body, state: p.state, ideaId: p.ideaId, createdAt: p.createdAt, decidedAt: p.decidedAt })
    .from(ideaProposal).where(eq(ideaProposal.userId, ctx.userId)).orderBy(asc(ideaProposal.createdAt), sql`rowid`).all();
}
/** Neuer Vorschlag des Kontos; der Eigentümer kommt immer aus `ctx`. */
export function insertProposal(ctx: UserContext, row: ProposalInsert): string {
  const id = ulid();
  database(ctx).insert(ideaProposal).values({ ...row, id, userId: ctx.userId }).run();
  return id;
}
/** Vorschläge des Kontos seit `since` (ISO), für die Tagesgrenze; in derselben Transaktion wie das Anlegen aufrufen. */
export function countOwnProposalsSince(ctx: UserContext, since: string): number {
  return database(ctx).select({ n: count() }).from(ideaProposal).where(and(eq(ideaProposal.userId, ctx.userId), gt(ideaProposal.createdAt, since))).get()?.n ?? 0;
}
/** Sprache des Kontos: Vorschläge entstehen in ihr. */
export function accountLocale(ctx: UserContext): 'de' | 'en' {
  return database(ctx).select({ locale: user.locale }).from(user).where(eq(user.id, ctx.userId)).get()?.locale === 'en' ? 'en' : 'de';
}
