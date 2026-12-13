import { APIError } from 'better-auth/api';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db/client';
import { runInTransaction } from '../db/tx';
import { catalogCandidate, catalogGame, catalogSet, catalogSetKey, catalogSourceKey } from '../db/schema/catalog';
import { assertAdmin } from '../auth/admin';
import type { UserContext } from '../auth/types';
import { gameModules } from '../modules/games';
import { getRuntime } from '../runtime';
import { applyBatch, createApplyRun, resolveSet } from './apply';
import { numberKey } from './ids';
import { requestPackageRun } from './job';
import { catalogRecordSchema, type CardRecord } from './records';
function error(code: 'NOT_FOUND' | 'BAD_REQUEST' | 'CONFLICT', message: string): never { throw APIError.from(code, { code, message }); }
export function initializeGames(db: Db): void {
  for (const game of gameModules()) db.insert(catalogGame).values({ id: game.manifest.id, kind: game.manifest.kind, enabled: false, updatedAt: new Date().toISOString() }).onConflictDoNothing().run();
}
export async function listGames(admin: UserContext) { const { db } = getRuntime(); assertAdmin(db, admin); return db.select().from(catalogGame).all(); }
export async function setGameEnabled(admin: UserContext, gameId: string, enabled: boolean): Promise<void> {
  const { db } = getRuntime();
  runInTransaction(db, tx => { assertAdmin(tx, admin); if (!gameModules().some(g => g.manifest.id === gameId)) error('NOT_FOUND', 'Spiel nicht gefunden'); tx.update(catalogGame).set({ enabled, updatedAt: new Date().toISOString() }).where(eq(catalogGame.id, gameId)).run(); });
  if (enabled) void requestPackageRun(getRuntime().scheduler);
}
export async function listCandidates(admin: UserContext, filter: { gameId?: string; status?: 'open' | 'approved' | 'rejected' } = {}) {
  const { db } = getRuntime(); assertAdmin(db, admin);
  return db.select().from(catalogCandidate).where(and(filter.gameId ? eq(catalogCandidate.gameId, filter.gameId) : undefined, filter.status ? eq(catalogCandidate.status, filter.status) : undefined)).all();
}
function openCandidate(db: Db, admin: UserContext, id: string) {
  assertAdmin(db, admin);
  const row = db.select().from(catalogCandidate).where(eq(catalogCandidate.id, id)).get();
  if (!row) error('NOT_FOUND', 'Kandidat nicht gefunden'); if (row.status !== 'open') error('CONFLICT', 'Kandidat bereits entschieden'); return row;
}
const patchSchema = z.strictObject({ setId: z.string().min(1).optional(), number: z.string().trim().min(1).optional(), variants: z.array(z.string().min(1)).min(1).optional() });
export async function completeCandidate(admin: UserContext, candidateId: string, patch: { setId?: string; number?: string; variants?: string[] }) {
  const { db } = getRuntime();
  return runInTransaction(db, tx => {
    const row = openCandidate(tx, admin, candidateId); const parsed = patchSchema.safeParse(patch); if (!parsed.success) error('BAD_REQUEST', parsed.error.message);
    const game = gameModules().find(g => g.manifest.id === row.gameId); if (!game) error('NOT_FOUND', 'Spiel nicht gefunden');
    const record = catalogRecordSchema.parse(row.record); if (record.type !== 'card') error('BAD_REQUEST', 'Nur Karten benötigen diese Merkmale');
    const next: CardRecord = { ...record };
    if (parsed.data.setId) {
      const key = tx.select({ source: catalogSetKey.source, externalId: catalogSetKey.externalId }).from(catalogSetKey).innerJoin(catalogSet, eq(catalogSetKey.setId, catalogSet.id)).where(and(eq(catalogSet.id, parsed.data.setId), eq(catalogSet.gameId, row.gameId))).get();
      if (!key) error('BAD_REQUEST', 'Set gehört nicht zu diesem Spiel'); next.setKey = key;
    }
    if (parsed.data.number !== undefined) next.number = parsed.data.number;
    if (parsed.data.variants) {
      if (parsed.data.variants.some(v => !game.manifest.variants.some(known => known.id === v))) error('BAD_REQUEST', 'Variante unbekannt');
      next.variants = parsed.data.variants;
      next.priceKeys = next.priceKeys.filter(p => next.variants.includes(p.variant));
    }
    return tx.update(catalogCandidate).set({ record: next }).where(eq(catalogCandidate.id, row.id)).returning().get();
  });
}
export function approveCandidateTx(tx: Db, candidateId: string): { itemId: string } {
    const row = tx.select().from(catalogCandidate).where(eq(catalogCandidate.id, candidateId)).get();
    if (!row) error('NOT_FOUND', 'Kandidat nicht gefunden'); if (row.status !== 'open') error('CONFLICT', 'Kandidat bereits entschieden'); const game = gameModules().find(g => g.manifest.id === row.gameId); if (!game) error('NOT_FOUND', 'Spiel nicht gefunden');
    const run = createApplyRun(game, { now: new Date() }); const record = catalogRecordSchema.parse(row.record);
    const missing: string[] = [];
    if (record.type === 'card') {
      if (!resolveSet(tx, row.gameId, record.setKey)) missing.push('Set fehlt');
      if (!numberKey(record.number)) missing.push('Nummer fehlt');
      if (!record.variants.length) missing.push('Variante fehlt');
      else if (record.variants.some(v => !game.manifest.variants.some(known => known.id === v))) missing.push('Variante unbekannt');
      if (!record.sourceKeys.some(k => k.source === game.manifest.primarySource)) missing.push('Primär-Schlüssel fehlt');
    }
    if (record.type === 'sealed' && (record.category.source !== game.manifest.sealedCategories.source || !game.manifest.sealedCategories.map[record.category.value])) missing.push('Kategorie unbekannt');
    if (missing.length) error('BAD_REQUEST', missing.join(', '));
    // Same admission path as automatic import, inside a rollback boundary. No weakened admin override.
    applyBatch(tx, run, [record]);
    if (run.counts.items.inserted !== 1) {
      const reason = tx.select().from(catalogCandidate).where(and(eq(catalogCandidate.gameId, row.gameId), eq(catalogCandidate.status, 'open'))).all().find(c => JSON.stringify(c.record) === JSON.stringify(record))?.reason ?? row.reason;
      if (/Dublette|Zuordnung|bereits/.test(reason) || run.counts.items.updated || run.counts.items.unchanged) error('CONFLICT', reason);
      error('BAD_REQUEST', reason.replace('Set unbekannt', 'Set fehlt'));
    }
    const key = record.type === 'card' ? record.sourceKeys.find(k => k.source === game.manifest.primarySource)! : record.type === 'sealed' ? record.keys[0] : error('BAD_REQUEST', 'Kein Produkt');
    const item = tx.select({ id: catalogSourceKey.itemId }).from(catalogSourceKey).where(and(eq(catalogSourceKey.source, key.source), eq(catalogSourceKey.externalId, key.externalId))).get()!;
    tx.update(catalogCandidate).set({ status: 'approved', decidedAt: run.now, itemId: item.id }).where(eq(catalogCandidate.id, row.id)).run(); return { itemId: item.id };
}
export async function approveCandidate(admin: UserContext, candidateId: string): Promise<{ itemId: string }> {
  const db = admin.db ?? getRuntime().db;
  return runInTransaction(db, tx => { assertAdmin(tx, admin); return approveCandidateTx(tx, candidateId); });
}
export async function rejectCandidate(admin: UserContext, candidateId: string): Promise<void> {
  const { db } = getRuntime(); runInTransaction(db, tx => { const row = openCandidate(tx, admin, candidateId); tx.update(catalogCandidate).set({ status: 'rejected', decidedAt: new Date().toISOString() }).where(eq(catalogCandidate.id, row.id)).run(); });
}
export async function runCatalogSyncNow(admin: UserContext, gameId: string) {
  const { db, scheduler } = getRuntime(); assertAdmin(db, admin);
  return scheduler.runNow('catalog-sync', { gameId });
}
