import type { CachedProductContext, ParsedProductUrl } from '../../../src/core/modules/source-module';
import { productListSchema, productListUrl, productSchema } from './product-list';
export function parseProductUrl(value: string): ParsedProductUrl | null {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port && url.port !== '443' || !['www.cardmarket.com', 'cardmarket.com'].includes(url.hostname)) return null;
    const parts = url.pathname.split('/').map(decodeURIComponent);
    if (parts.length < 6 || !/^[a-z]{2}$/.test(parts[1]) || parts[3] !== 'Products' || parts[4] === 'Search' || !parts.at(-1) || parts.some(p => /[/\\]/.test(p))) return null;
    if (parts[4] !== 'Singles' && parts.length !== 6) return null;
    return { gameKey: parts[2], categoryKey: parts[4], productSlug: parts.at(-1)! };
  } catch { return null; }
}
export function slugify(name: string): string {
  return name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9\s-]/g, '').replace(/[\s-]+/g, '-').replace(/^-|-$/g, '');
}
export async function cachedProductList(ctx: CachedProductContext, config: Record<string, unknown>) {
  const idGame = Number(config.idGame); if (!Number.isSafeInteger(idGame) || idGame < 1) return null;
  const raw = await ctx.readCachedJson(productListUrl(idGame)); if (raw === null) return null;
  const list = productListSchema.safeParse(raw); if (!list.success) return null;
  return list.data.products.flatMap(raw => {
    ctx.signal.throwIfAborted(); const parsed = productSchema.safeParse(raw); if (!parsed.success) return [];
    const p = parsed.data; return [{ externalId: p.idProduct, name: p.name, category: p.categoryName, ...(p.idExpansion ? { expansionId: p.idExpansion } : {}) }];
  });
}
