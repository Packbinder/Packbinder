import { z } from 'zod';
import type { LoaderContext } from '../../../src/core/modules/game-module';
import { SourceFetchError } from '../../../src/core/catalog/fetch';
export const externalId = z.union([z.string().min(1), z.number().int().positive()]).transform(String);
const expansionId = z.union([z.literal(0).transform(() => undefined), externalId]).optional();
export const productSchema = z.object({ idProduct: externalId, idExpansion: expansionId, name: z.string().min(1), categoryName: z.string().min(1), dateAdded: z.string().optional() });
export const productListSchema = z.object({ products: z.array(z.unknown()) });
export const singleSchema = z.object({ idProduct: externalId, idExpansion: expansionId });
export const namedSingleSchema = singleSchema.extend({ name: z.string().min(1) });
export async function readNamedSingles(ctx: LoaderContext, idGame: number) {
  return read(ctx, productListUrl(idGame, 'singles'), namedSingleSchema);
}
export const productListUrl = (idGame: number, kind = 'nonsingles') => `https://downloads.s3.cardmarket.com/productCatalog/productList/products_${kind}_${idGame}.json`;
export async function readProductList(ctx: LoaderContext, idGame: number) {
  return read(ctx, productListUrl(idGame), productSchema);
}
export async function readSingles(ctx: LoaderContext, idGame: number) {
  return read(ctx, productListUrl(idGame, 'singles'), singleSchema);
}
async function read<T>(ctx: LoaderContext, url: string, schema: z.ZodType<T>): Promise<T[]> {
  const raw = productListSchema.safeParse(await ctx.fetchJson('cardmarket', url));
  if (!raw.success) throw new SourceFetchError('cardmarket', url, 200, 'Ungültige Produktliste');
  const products: T[] = [];
  for (const entry of raw.data.products) {
    ctx.signal.throwIfAborted();
    const parsed = schema.safeParse(entry);
    if (parsed.success) products.push(parsed.data);
    else ctx.log(JSON.stringify({ invalid: { source: 'cardmarket', externalId: String((entry as { idProduct?: unknown } | null)?.idProduct ?? 'unknown'), reason: 'schema' } }));
  }
  return products;
}
