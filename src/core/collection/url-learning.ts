import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import type { UserContext } from '../auth/types';
import type { SourceRef } from '../db/schema/collection';
import type { CachedProductContext } from '../modules/source-module';
import { coreCategorySchema } from '../modules/game-manifest';
import { sourceModules } from '../modules/sources';
import { gameModules } from '../modules/games';
import { getRuntime } from '../runtime';
import { catalogGame, catalogItem, catalogSourceKey } from '../db/schema/catalog';
import { catalogLink } from '../db/schema/collection';
import { collectionTransaction } from './commands';
import { collectionConfig, fail, validName, validUrl } from './rules';
import { checkRate, takeRate } from './repo/store';
import { insertOwnProduct } from './repo/products';
export type UrlLearningResult = { result: 'catalog'; itemId: string; hint?: 'list-unavailable' } | { result: 'own'; ownProductId: string; evidence: SourceRef['evidence']; hint?: 'list-unavailable' };
/** Quelle, aus deren Produktlinks ein Spiel lernen kann, mit dem Namen aus dem Quellen-Modul (Plan M5, B3). */
export function urlLearningSource(gameId: string): { id: string; name: string } | null {
  const manifest = gameModules().find(g => g.manifest.id === gameId)?.manifest; if (!manifest) return null;
  const source = sourceModules().find(s => s.parseProductUrl && s.slugify && typeof manifest.sources[s.id]?.urlGame === 'string');
  return source ? { id: source.id, name: source.name ?? new URL(source.url).hostname } : null;
}
export async function learnFromProductUrl(ctx: UserContext, url: string): Promise<UrlLearningResult> {
  const input = validUrl(url); const sources = sourceModules();
  const match = sources.flatMap(source => { const parsed = source.parseProductUrl?.(url); return parsed && source.slugify ? [{ source, parsed }] : []; });
  if (match.length !== 1) fail('INVALID_URL');
  const { source, parsed } = match[0];
  const games = gameModules().filter(g => g.manifest.sources[source.id]?.urlGame === parsed.gameKey);
  if (games.length !== 1) fail('UNKNOWN_GAME');
  const manifest = games[0].manifest; const config = manifest.sources[source.id];
  const categories = config.urlCategories && typeof config.urlCategories === 'object' ? config.urlCategories as Record<string, unknown> : {};
  const category = coreCategorySchema.safeParse(categories[parsed.categoryKey]);
  const cache: CachedProductContext = { signal: new AbortController().signal, async readCachedJson(value) {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.username || u.password || u.port && u.port !== '443' || !source.hosts.includes(u.hostname)) return null;
    const file = join(getRuntime().config.dataDir, 'cache/sources', encodeURIComponent(source.id), createHash('sha256').update(value).digest('hex') + '.json');
    try { return (JSON.parse(await readFile(file, 'utf8')) as { data?: unknown }).data ?? null; }
    catch (error) { if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
  } };
  // #101: Bei ausgeschöpfter Grenze wird die Liste nicht gelesen. Gezählt wird weiter erst beim eigenen Produkt; ein Katalogtreffer zählt nicht.
  collectionTransaction(ctx, scoped => checkRate(scoped, 'product', collectionConfig().productLimitPerHour));
  // Cached metadata is the only I/O capability provided to the source; URLs are never requested.
  const list = category.success && source.cachedProductList ? await source.cachedProductList(cache, config) : [];
  const hint = list === null ? 'list-unavailable' as const : undefined;
  const products = (list ?? []).filter(p => category.success && manifest.sealedCategories.source === source.id && manifest.sealedCategories.map[p.category] === category.data && source.slugify!(p.name) === parsed.productSlug);
  return collectionTransaction(ctx, scoped => {
    const db = scoped.db!;
    if (!db.select().from(catalogGame).where(and(eq(catalogGame.id, manifest.id), eq(catalogGame.enabled, true))).get()) fail('UNKNOWN_GAME');
    let itemId: string | undefined;
    if (products.length === 1) {
      itemId = db.select({ id: catalogItem.id }).from(catalogSourceKey).innerJoin(catalogItem, eq(catalogItem.id, catalogSourceKey.itemId))
        .where(and(eq(catalogSourceKey.source, source.id), eq(catalogSourceKey.externalId, products[0].externalId), eq(catalogItem.gameId, manifest.id), eq(catalogItem.kind, 'sealed'), eq(catalogItem.status, 'active'))).get()?.id;
    }
    const known = list === null && category.success ? db.select().from(catalogItem).where(and(eq(catalogItem.gameId, manifest.id), eq(catalogItem.kind, 'sealed'), eq(catalogItem.category, category.data), eq(catalogItem.status, 'active'))).all()
      .filter(item => [item.nameEn, item.nameDe].some(name => name && source.slugify!(name) === parsed.productSlug)) : [];
    if (known.length === 1) itemId = known[0].id;
    if (itemId) {
      const row = { itemId, source: source.id, path: input.pathname, learnedAt: new Date().toISOString() };
      db.insert(catalogLink).values(row).onConflictDoUpdate({ target: [catalogLink.itemId, catalogLink.source], set: row }).run();
      return { result: 'catalog', itemId, ...(hint ? { hint } : {}) };
    }
    const evidence = products.length > 1 || known.length > 1 ? 'ambiguous' : products.length === 1 ? 'unique' : 'none';
    const ref: SourceRef = { source: source.id, url, evidence, ...(evidence === 'unique' ? { externalId: products[0].externalId } : {}) };
    takeRate(scoped, 'product', collectionConfig().productLimitPerHour);
    // Internal trust boundary: no exported option can supply verified evidence.
    const name = validName((products[0]?.name ?? parsed.productSlug.replace(/-/g, ' ')).slice(0, 120), 120);
    const own = insertOwnProduct(scoped, { gameId: manifest.id, kind: 'sealed', name, category: category.success ? category.data : 'other', languages: [...manifest.languages], variants: [],
      editionNote: null, releaseDate: null, setId: null, number: null, rarity: null, sourceRef: ref });
    return { result: 'own', ownProductId: own.id, evidence, ...(hint ? { hint } : {}) };
  });
}
