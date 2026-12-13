import type { GameModule } from '../../../src/core/modules/game-module';
import type { GameManifest } from '../../../src/core/modules/game-manifest';
import { productListSchema, productListUrl, productSchema, readProductList } from '../../sources/cardmarket/product-list';
export function createSealedModule(manifest: GameManifest): GameModule {
  const url = productListUrl(Number(manifest.sources.cardmarket.idGame));
  return { manifest, probeList: { url, schema: productListSchema.extend({ products: productSchema.array() }) }, async *load(ctx) {
    for (const p of await readProductList(ctx, Number(manifest.sources.cardmarket.idGame))) {
      ctx.signal.throwIfAborted();
      if (!manifest.sealedCategories.map[p.categoryName]) { ctx.log(JSON.stringify({ skippedCategory: 1 })); continue; }
      yield { type: 'sealed', nameEn: p.name, keys: [{ source: 'cardmarket', externalId: p.idProduct }], category: { source: 'cardmarket', value: p.categoryName },
        priceKeys: manifest.sealedPriceKeys.map(rule => ({ ...rule, externalId: p.idProduct })),
        origin: { nameEn: 'cardmarket', keys: 'cardmarket', category: 'packbinder', priceKeys: 'packbinder' } };
    }
  } };
}
