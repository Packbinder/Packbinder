import { and, eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { runInTransaction } from '../db/tx';
import { catalogCandidate } from '../db/schema/catalog';
import { gameModules } from '../modules/games';
import { OWN_ORIGIN } from './fields';
import { canonicalHash, catalogRecordSchema } from './records';
// Only the stored candidate format is upgraded; this never admits or merges catalog objects.
export function upgradeCandidateRecords(db: Db): { upgraded: number; rejected: number } {
  return runInTransaction(db, tx => {
    const result = { upgraded: 0, rejected: 0 };
    for (const row of tx.select().from(catalogCandidate).where(eq(catalogCandidate.status, 'open')).all()) {
      if (catalogRecordSchema.safeParse(row.record).success) continue;
      try {
        const m = gameModules().find(g => g.manifest.id === row.gameId)?.manifest;
        if (!m || !row.record || typeof row.record !== 'object') throw Error('unknown game/record');
        const legacy = structuredClone(row.record) as Record<string, unknown>;
        const origin = { ...(legacy.origin as Record<string, string> ?? {}) };
        if (origin.sourceKeys) { origin.keys = origin.sourceKeys; delete origin.sourceKeys; }
        if (legacy.type === 'set' && legacy.key) {
          legacy.keys = [legacy.key]; delete legacy.key;
          origin.keys ??= m.primarySource; origin.code ??= m.primarySource;
        } else if (legacy.type === 'sealed') {
          // M3a supported only Cardmarket: its legacy product ID belongs to this
          // manifest's sealed source. This is not a source mapping for newer formats.
          const source = m.sealedCategories.source;
          if (typeof legacy.cardmarketIdProduct !== 'string' || typeof legacy.cardmarketCategory !== 'string') throw Error('unknown sealed format');
          const externalId = legacy.cardmarketIdProduct;
          legacy.keys = [{ source, externalId }]; legacy.category = { source, value: legacy.cardmarketCategory };
          legacy.priceKeys = m.sealedPriceKeys.filter(rule => rule.source === source).map(rule => ({ ...rule, externalId }));
          delete legacy.cardmarketIdProduct; delete legacy.cardmarketCategory;
          origin.keys ??= source; origin.category = OWN_ORIGIN; origin.priceKeys = OWN_ORIGIN;
        } else if (legacy.type === 'card' && Array.isArray(legacy.priceKeys)) {
          legacy.priceKeys = legacy.priceKeys.map(p => {
            const rule = m.priceKeys[p.variant]?.filter(r => r.source === p.source);
            if (!rule?.length) throw Error('unknown price rule');
            if (rule.length !== 1) throw Error('ambiguous price rule');
            return { ...p, field: rule[0].field };
          });
          origin.priceKeys = OWN_ORIGIN;
        }
        if (legacy.setKey) origin.setKey = OWN_ORIGIN;
        legacy.origin = origin;
        const record = catalogRecordSchema.parse(legacy); const hash = canonicalHash(record);
        const duplicate = tx.select().from(catalogCandidate).where(and(eq(catalogCandidate.gameId, row.gameId), eq(catalogCandidate.recordHash, hash))).get();
        if (duplicate && duplicate.id !== row.id) throw Error('duplicate candidate');
        tx.update(catalogCandidate).set({ record, recordHash: hash }).where(eq(catalogCandidate.id, row.id)).run(); result.upgraded++;
      } catch {
        tx.update(catalogCandidate).set({ status: 'rejected', reason: 'Format M3a: nicht eindeutig umschreibbar', decidedAt: new Date().toISOString() }).where(eq(catalogCandidate.id, row.id)).run(); result.rejected++;
      }
    }
    return result;
  });
}
