import { and, asc, count, desc, eq, inArray, isNull, ne } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { catalogCorrection, catalogItem } from '../../db/schema/catalog';
import { catalogConfirmation, catalogCorrectionProposal } from '../../db/schema/collection';
import { setCorrection, variantOf, type ScalarField } from '../../catalog/corrections';

// Korrekturvorschläge über Konten hinweg (Spec Katalog korrigieren §3.2): Prüfende sehen Objekt, Feld, Werte und Notiz, nie das Konto.
const p = catalogCorrectionProposal;
// `gameIds` null: alle Spiele (Verwaltung); `needsAdmin`: auch Vorschläge, die nur der Admin verwerfen kann.
function scope(exceptUserId: string | null, gameIds: string[] | null, needsAdmin: boolean) {
  return and(gameIds ? inArray(catalogItem.gameId, gameIds) : undefined, eq(catalogItem.status, 'active'), exceptUserId === null ? undefined : ne(p.userId, exceptUserId), needsAdmin ? undefined : isNull(p.needsAdminAt));
}
export type OpenCorrection = { id: string; itemId: string; gameId: string; kind: 'card' | 'sealed'; name: string; nameDe: string | null; field: string; current: string; value: string; note: string | null; needsAdmin: boolean; createdAt: string };
/** Offene Vorschläge in diesen Spielen (höchstens 200); `exceptUserId` blendet die eigenen aus. */
export function openCorrections(tx: Db, exceptUserId: string | null, gameIds: string[] | null, needsAdmin: boolean): OpenCorrection[] {
  if (gameIds && !gameIds.length) return [];
  return tx.select({ proposal: p, item: catalogItem }).from(p).innerJoin(catalogItem, eq(catalogItem.id, p.itemId)).where(scope(exceptUserId, gameIds, needsAdmin))
    .orderBy(asc(p.createdAt), asc(p.id)).limit(200).all().map(({ proposal, item }) => ({
      id: proposal.id, itemId: item.id, gameId: item.gameId, kind: item.kind, name: item.nameEn, nameDe: item.nameDe, field: proposal.field,
      current: variantOf(proposal.field) !== null ? '' : item[proposal.field as ScalarField] ?? '', value: proposal.value, note: proposal.note,
      needsAdmin: proposal.needsAdminAt !== null, createdAt: proposal.createdAt }));
}
export function openCorrectionCount(tx: Db, exceptUserId: string | null, gameIds: string[]): number {
  if (!gameIds.length) return 0;
  // CROSS JOIN hält die kleinen Vorschläge außen; sonst läuft SQLite zuerst durch den ganzen Spielkatalog.
  return tx.select({ n: count() }).from(p).crossJoin(catalogItem).where(and(eq(catalogItem.id, p.itemId), scope(exceptUserId, gameIds, false))).get()!.n;
}
/** Intern für Bestätigen: mit Eigentümer, der nie die Oberfläche erreicht. */
export function proposalById(tx: Db, id: string) {
  return tx.select({ id: p.id, userId: p.userId, itemId: p.itemId, field: p.field, value: p.value, needsAdminAt: p.needsAdminAt, gameId: catalogItem.gameId, itemStatus: catalogItem.status })
    .from(p).innerJoin(catalogItem, eq(catalogItem.id, p.itemId)).where(eq(p.id, id)).get();
}
/** Konkurrierende Vorschläge für dasselbe Feld desselben Objekts. */
export function siblingProposals(tx: Db, proposal: { id: string; itemId: string; field: string }): string[] {
  return tx.select({ id: p.id }).from(p).where(and(eq(p.itemId, proposal.itemId), eq(p.field, proposal.field), ne(p.id, proposal.id))).all().map(r => r.id);
}
function remove(tx: Db, ids: string[]): void {
  if (!ids.length) return;
  tx.update(catalogConfirmation).set({ revokedAt: new Date().toISOString() }).where(and(eq(catalogConfirmation.subjectKind, 'correction'), inArray(catalogConfirmation.subjectId, ids), isNull(catalogConfirmation.revokedAt))).run();
  tx.delete(p).where(inArray(p.id, ids)).run();
}
/**
 * Bestätigt: der Vorschlag wird zur Korrektur ohne Urheber und sofort angewendet; die übrigen Vorschläge für dieses Feld fallen weg, ihre
 * Bestätigungen werden widerrufen. Belegte Nummer: nichts ändert sich, der Vorschlag geht an den Admin (`needs-admin`).
 */
export function acceptProposal(tx: Db, proposal: { id: string; itemId: string; field: string; value: string }, now: string): 'corrected' | 'needs-admin' {
  if (setCorrection(tx, proposal.itemId, proposal.field, proposal.value, now) === 'number-taken') {
    tx.update(p).set({ needsAdminAt: now }).where(eq(p.id, proposal.id)).run(); return 'needs-admin';
  }
  remove(tx, [proposal.id, ...siblingProposals(tx, proposal)]);
  return 'corrected';
}
/** Admin verwirft einen offenen Vorschlag; false, wenn es ihn nicht gibt. */
export function discardProposal(tx: Db, id: string): boolean {
  if (!tx.select({ id: p.id }).from(p).where(eq(p.id, id)).get()) return false;
  remove(tx, [id]); return true;
}
/** Stillgelegtes Objekt: offene Vorschläge werden geschlossen, Korrekturen bleiben (Spec §4). */
export function closeItemProposals(tx: Db, itemId: string): void {
  remove(tx, tx.select({ id: p.id }).from(p).where(eq(p.itemId, itemId)).all().map(r => r.id));
}
/** Liste „Bestätigt“ der Verwaltung: Korrekturen mit Quellwert, neueste zuerst, eine Seite in SQL. */
export function correctionsPage(tx: Db, limit: number, offset: number) {
  const total = tx.select({ n: count() }).from(catalogCorrection).get()!.n;
  const rows = limit > 0 ? tx.select({ itemId: catalogCorrection.itemId, field: catalogCorrection.field, value: catalogCorrection.value, sourceValue: catalogCorrection.sourceValue,
    acceptedAt: catalogCorrection.acceptedAt, name: catalogItem.nameEn, nameDe: catalogItem.nameDe, gameId: catalogItem.gameId, kind: catalogItem.kind })
    .from(catalogCorrection).innerJoin(catalogItem, eq(catalogItem.id, catalogCorrection.itemId))
    .orderBy(desc(catalogCorrection.acceptedAt), asc(catalogCorrection.itemId), asc(catalogCorrection.field)).limit(limit).offset(offset).all() : [];
  return { total, rows };
}
