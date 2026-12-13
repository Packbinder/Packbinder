import { and, count, eq, inArray } from 'drizzle-orm';
import { ulid } from 'ulidx';
import type { UserContext } from '../../auth/types';
import { getRuntime } from '../../runtime';
import { catalogConfirmation, catalogCorrectionProposal } from '../../db/schema/collection';

// Eigene Korrekturvorschläge (Spec Katalog korrigieren §3.1): jede Abfrage nennt das Konto.
const database = (ctx: UserContext) => ctx.db ?? getRuntime().db;
export type OwnProposal = { id: string; itemId: string; field: string; value: string };
export function openProposalCount(ctx: UserContext): number {
  return database(ctx).select({ n: count() }).from(catalogCorrectionProposal).where(eq(catalogCorrectionProposal.userId, ctx.userId)).get()!.n;
}
/** Offener eigener Vorschlag für dasselbe Feld (wird beim neuen Vorschlag ersetzt). */
export function ownProposalFor(ctx: UserContext, itemId: string, field: string) {
  return database(ctx).select().from(catalogCorrectionProposal).where(and(eq(catalogCorrectionProposal.userId, ctx.userId), eq(catalogCorrectionProposal.itemId, itemId), eq(catalogCorrectionProposal.field, field))).get();
}
/**
 * Legt einen Vorschlag an; ein offener desselben Kontos für dasselbe Feld fällt weg. Der neue bekommt eine neue ID, Bestätigungen des alten
 * zählen nicht weiter (sie hängen an seiner ID).
 */
export function insertProposal(ctx: UserContext, row: { itemId: string; field: string; value: string; note: string | null }): OwnProposal {
  const db = database(ctx);
  db.delete(catalogCorrectionProposal).where(and(eq(catalogCorrectionProposal.userId, ctx.userId), eq(catalogCorrectionProposal.itemId, row.itemId), eq(catalogCorrectionProposal.field, row.field))).run();
  const id = ulid();
  db.insert(catalogCorrectionProposal).values({ id, userId: ctx.userId, ...row, createdAt: new Date().toISOString() }).run();
  return { id, itemId: row.itemId, field: row.field, value: row.value };
}
export function removeProposal(ctx: UserContext, id: string): boolean {
  return database(ctx).delete(catalogCorrectionProposal).where(and(eq(catalogCorrectionProposal.id, id), eq(catalogCorrectionProposal.userId, ctx.userId))).run().changes > 0;
}
export function ownProposals(ctx: UserContext, itemIds: readonly string[]): OwnProposal[] {
  const db = database(ctx); const out: OwnProposal[] = [];
  for (let i = 0; i < itemIds.length; i += 500) out.push(...db.select({ id: catalogCorrectionProposal.id, itemId: catalogCorrectionProposal.itemId, field: catalogCorrectionProposal.field, value: catalogCorrectionProposal.value })
    .from(catalogCorrectionProposal).where(and(eq(catalogCorrectionProposal.userId, ctx.userId), inArray(catalogCorrectionProposal.itemId, itemIds.slice(i, i + 500)))).all());
  return out;
}
/** Eine Bestätigung zählt für genau einen von konkurrierenden Vorschlägen (Spec §3.2): eigene Bestätigungen der übrigen werden widerrufen. */
export function revokeOwnConfirmations(ctx: UserContext, proposalIds: readonly string[]): void {
  if (!proposalIds.length) return;
  database(ctx).update(catalogConfirmation).set({ revokedAt: new Date().toISOString() }).where(and(eq(catalogConfirmation.userId, ctx.userId), eq(catalogConfirmation.subjectKind, 'correction'),
    inArray(catalogConfirmation.subjectId, [...proposalIds]))).run();
}
