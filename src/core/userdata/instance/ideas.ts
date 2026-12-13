import { and, asc, count, eq, inArray, isNull, sql } from 'drizzle-orm';
import { ulid } from 'ulidx';
import type { Db } from '../../db/client';
import { idea, ideaProposal, ideaVote } from '../../db/schema/ideas';

// Ideen über alle Konten (Spec Umzug §4): Stimmenzahlen und offene Vorschläge für den Admin. Keine Funktion hier gibt eine
// Konto-ID heraus; wer gestimmt oder vorgeschlagen hat, sieht nur das eigene Konto über `src/core/ideas/repo/`.
export type IdeaRow = typeof idea.$inferSelect;
export type IdeaInsert = Pick<IdeaRow, 'titleDe' | 'titleEn' | 'bodyDe' | 'bodyEn'> & Partial<Pick<IdeaRow, 'topics' | 'status' | 'createdAt'>>;
export type PendingProposal = { id: string; locale: 'de' | 'en'; title: string; body: string; createdAt: string };
// Zusammenlegen hält Ketten flach; die Grenze schützt nur vor einem kaputten Zyklus.
const MAX_MERGE_STEPS = 5;

export function visibleIdeas(tx: Db): IdeaRow[] {
  return tx.select().from(idea).where(isNull(idea.mergedIntoId)).orderBy(asc(idea.createdAt), asc(idea.id)).all();
}
export function ideaById(tx: Db, id: string): IdeaRow | undefined {
  return tx.select().from(idea).where(eq(idea.id, id)).get();
}
/** Sichtbare Idee, in der `id` (auch über Zusammenlegen) aufgegangen ist, sonst `null`. */
export function resolveIdeaId(tx: Db, id: string): string | null {
  let row = ideaById(tx, id);
  for (let step = 0; row?.mergedIntoId && step < MAX_MERGE_STEPS; step++) row = ideaById(tx, row.mergedIntoId);
  return row && !row.mergedIntoId ? row.id : null;
}
/** Stimmen je Idee; nur Zahlen. */
export function voteCounts(tx: Db, ideaIds?: string[]): Map<string, number> {
  const rows = tx.select({ ideaId: ideaVote.ideaId, n: count() }).from(ideaVote)
    .where(ideaIds ? inArray(ideaVote.ideaId, ideaIds) : undefined).groupBy(ideaVote.ideaId).all();
  return new Map(rows.map(r => [r.ideaId, r.n]));
}
export function insertIdea(tx: Db, input: IdeaInsert): string {
  const id = ulid(); const now = new Date().toISOString();
  tx.insert(idea).values({ ...input, id, status: input.status ?? 'open', createdAt: input.createdAt ?? now, updatedAt: now }).run();
  return id;
}
export function updateIdea(tx: Db, id: string, patch: Partial<Pick<IdeaRow, 'titleDe' | 'titleEn' | 'bodyDe' | 'bodyEn' | 'status' | 'topics'>>): void {
  tx.update(idea).set({ ...patch, updatedAt: new Date().toISOString() }).where(eq(idea.id, id)).run();
}
/** Offene Vorschläge aller Konten für die Verwaltung, ohne Urheber. */
export function pendingProposals(tx: Db): PendingProposal[] {
  const p = ideaProposal;
  return tx.select({ id: p.id, locale: p.locale, title: p.title, body: p.body, createdAt: p.createdAt }).from(p)
    .where(eq(p.state, 'pending')).orderBy(asc(p.createdAt), sql`rowid`).all();
}
export function pendingProposal(tx: Db, id: string): PendingProposal | undefined {
  return pendingProposals(tx).find(p => p.id === id);
}
/** Entscheidet einen offenen Vorschlag; `false`, wenn er nicht (mehr) offen ist. */
export function decideProposal(tx: Db, id: string, state: 'approved' | 'rejected', ideaId: string | null): boolean {
  return tx.update(ideaProposal).set({ state, ideaId, decidedAt: new Date().toISOString() })
    .where(and(eq(ideaProposal.id, id), eq(ideaProposal.state, 'pending'))).run().changes > 0;
}
/**
 * Legt `sourceId` in `targetId` zusammen: Stimmen wandern ohne Doppelte, freigegebene Vorschläge zeigen aufs Ziel, früher
 * in die Quelle gelegte Ideen ebenfalls; die Quelle verschwindet aus der Liste.
 */
export function mergeIdeaRows(tx: Db, sourceId: string, targetId: string): void {
  tx.run(sql`INSERT OR IGNORE INTO idea_vote (user_id, idea_id, created_at) SELECT user_id, ${targetId}, created_at FROM idea_vote WHERE idea_id = ${sourceId}`);
  tx.delete(ideaVote).where(eq(ideaVote.ideaId, sourceId)).run();
  tx.update(ideaProposal).set({ ideaId: targetId }).where(eq(ideaProposal.ideaId, sourceId)).run();
  const now = new Date().toISOString();
  tx.update(idea).set({ mergedIntoId: targetId, updatedAt: now }).where(eq(idea.mergedIntoId, sourceId)).run();
  tx.update(idea).set({ mergedIntoId: targetId, updatedAt: now }).where(eq(idea.id, sourceId)).run();
}
