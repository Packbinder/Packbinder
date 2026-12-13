import { and, eq } from 'drizzle-orm';
import type { UserContext } from '../auth/types';
import { catalogGame, catalogItem } from '../db/schema/catalog';
import { correctable, variantOf, type ScalarField } from '../catalog/corrections';
import * as repo from './repo/corrections';
import { takeRate } from './repo/store';
import { fail, gameManifest } from './rules';
import { collectionTransaction } from './transaction';

/** Grenzen der Vorschläge (Spec Katalog korrigieren §3.1): je Stunde und Konto, offene je Konto. */
export const CORRECTION_LIMITS = { perHour: 20, open: 200 };
const MAX: Record<ScalarField, number> = { nameEn: 200, nameDe: 200, number: 20, rarity: 60 };
export type CorrectionInput = { itemId: string; field: string; value: string; note?: string | null };

/** Prüft und normiert den Wert je Feld (§2); `CORRECTION_INVALID` bei falschem Feld, Länge oder Variante, `CORRECTION_UNCHANGED` beim heutigen Wert. */
function correctionValue(item: typeof catalogItem.$inferSelect, field: string, raw: unknown): string {
  if (!correctable(item.kind, field) || typeof raw !== 'string') fail('CORRECTION_INVALID');
  const variant = variantOf(field);
  if (variant !== null) {
    if (raw !== 'true' || !gameManifest(item.gameId).variants.some(v => v.id === variant) || item.variants?.includes(variant)) fail('CORRECTION_INVALID');
    return 'true';
  }
  const value = raw.trim(); const key = field as ScalarField;
  if (value.length > MAX[key] || (key !== 'nameDe' && !value.length)) fail('CORRECTION_INVALID');
  if (value === (item[key] ?? '')) fail('CORRECTION_UNCHANGED');
  return value;
}

/** Schlägt an einer Katalogzeile einen richtigen Wert vor; jedes angemeldete Konto in eingeschalteten Spielen. */
export async function proposeCorrection(ctx: UserContext, input: CorrectionInput): Promise<{ proposal: repo.OwnProposal }> {
  return collectionTransaction(ctx, scoped => {
    const db = scoped.db!;
    const item = typeof input?.itemId === 'string' ? db.select().from(catalogItem).innerJoin(catalogGame, and(eq(catalogGame.id, catalogItem.gameId), eq(catalogGame.enabled, true)))
      .where(and(eq(catalogItem.id, input.itemId), eq(catalogItem.status, 'active'))).get()?.catalog_item : undefined;
    if (!item) fail('NOT_FOUND');
    const value = correctionValue(item, input.field, input.value);
    if (input.note != null && typeof input.note !== 'string') fail('CORRECTION_INVALID');
    const note = input.note?.trim() || null; if (note && note.length > 500) fail('CORRECTION_INVALID');
    const replaced = repo.ownProposalFor(scoped, item.id, input.field) ? 1 : 0;
    if (repo.openProposalCount(scoped) - replaced >= CORRECTION_LIMITS.open) fail('CORRECTION_LIMIT');
    takeRate(scoped, 'correction', CORRECTION_LIMITS.perHour);
    return { proposal: repo.insertProposal(scoped, { itemId: item.id, field: input.field, value, note }) };
  });
}
/** Zieht einen eigenen offenen Vorschlag zurück. */
export async function withdrawCorrection(ctx: UserContext, id: string): Promise<void> {
  collectionTransaction(ctx, scoped => { if (typeof id !== 'string' || !repo.removeProposal(scoped, id)) fail('NOT_FOUND'); });
}
/** Eigene offene Vorschläge je Objekt (Hinweis „Korrektur beantragt“ an der Katalogzeile). */
export async function ownCorrections(ctx: UserContext, itemIds: readonly string[]): Promise<Map<string, Omit<repo.OwnProposal, 'itemId'>[]>> {
  const rows = collectionTransaction(ctx, scoped => repo.ownProposals(scoped, itemIds));
  const out = new Map<string, Omit<repo.OwnProposal, 'itemId'>[]>();
  for (const { itemId, ...rest } of rows) out.set(itemId, [...out.get(itemId) ?? [], rest]);
  return out;
}
