import { and, eq, gte } from 'drizzle-orm';
import type { Db } from '../db/client';
import { runInTransaction } from '../db/tx';
import { sourceProduct, sourceProductGroup } from '../db/schema/catalog';
import type { GameModule } from '../modules/game-module';
import { gameSources } from '../modules/sources';
import { sourceEnabled } from '../settings';
import { withGuideFile } from '../pricing/guide-file';
import { requestBudget } from '../pricing/source-requests';
import { productNameKey } from './catalog';
import { imageSourceEnabled, imagesEnabled } from './settings';

/** Produktlisten je Gruppe höchstens wöchentlich, je Lauf und Spiel höchstens `groupsPerRun` Anfragen (Spec Bilder B1d (2)). */
export const PRODUCT_REFRESH = { maxAgeDays: 7, groupsPerRun: 200 };
export type ProductImageResult = { status: 'ok' | 'error'; groups: number; products: number; error?: string };

/**
 * Produktcache im Preis-Lauf des Workers: nur bei Bilder an, eingeschalteter Bildquelle und eingeschalteter Quelle; Anfragen über
 * denselben Weg und dasselbe Tagesbudget wie die Preise. Je Gruppe ersetzt eine Transaktion deren Produkte. Fehler lassen den
 * Preis-Lauf unberührt und stehen im Ergebnis.
 */
export async function refreshProductImages(db: Db, game: GameModule, opts: { signal: AbortSignal; version: string; now?: Date; fetchImpl?: typeof fetch }): Promise<Record<string, ProductImageResult>> {
  const results: Record<string, ProductImageResult> = {};
  if (!imagesEnabled(db)) return results;
  const now = opts.now ?? new Date(); const since = new Date(now.getTime() - PRODUCT_REFRESH.maxAgeDays * 86400000).toISOString();
  for (const source of gameSources(game.manifest)) {
    if (!source.productImages || !source.images?.sealed || !imageSourceEnabled(db, source.id) || !sourceEnabled(db, source.id, source)) continue;
    const gameId = game.manifest.id; const result: ProductImageResult = { status: 'ok', groups: 0, products: 0 };
    const fresh = new Set(db.select({ groupId: sourceProductGroup.groupId }).from(sourceProductGroup)
      .where(and(eq(sourceProductGroup.source, source.id), eq(sourceProductGroup.gameId, gameId), gte(sourceProductGroup.fetchedAt, since))).all().map(r => r.groupId));
    try {
      await withGuideFile(source, { signal: opts.signal, version: opts.version, fetchImpl: opts.fetchImpl, budget: requestBudget(db, source) }, async ctx => {
        for await (const group of source.productImages!(ctx, game.manifest.sources[source.id] ?? {}, { fresh: id => fresh.has(id), limit: PRODUCT_REFRESH.groupsPerRun })) {
          opts.signal.throwIfAborted(); const fetchedAt = now.toISOString();
          runInTransaction(db, tx => {
            tx.delete(sourceProduct).where(and(eq(sourceProduct.source, source.id), eq(sourceProduct.gameId, gameId), eq(sourceProduct.groupId, group.groupId))).run();
            for (const p of group.products) tx.insert(sourceProduct).values({ source: source.id, gameId, externalId: p.ref, imageRef: p.ref, nameKey: productNameKey(p.name), groupId: group.groupId, groupName: group.groupName, groupCode: group.groupCode, fetchedAt }).onConflictDoNothing().run();
            tx.insert(sourceProductGroup).values({ source: source.id, gameId, groupId: group.groupId, fetchedAt }).onConflictDoUpdate({ target: [sourceProductGroup.source, sourceProductGroup.gameId, sourceProductGroup.groupId], set: { fetchedAt } }).run();
          });
          result.groups++; result.products += group.products.length;
        }
      });
    } catch (error) { opts.signal.throwIfAborted(); result.status = 'error'; result.error = (error as Error).message; }
    results[source.id] = result;
  }
  return results;
}
