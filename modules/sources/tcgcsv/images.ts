import { z } from 'zod';
import type { ImageSource, PriceGuideContext, ProductImageGroup } from '../../../src/core/modules/source-module';
import { SourceFetchError } from '../../../src/core/catalog/fetch';
import { BASE, configSchema } from './price-guide';
// TCGplayer-Bilder über TCGCSV (Spec Bilder B1d (2)): nur Sealed, nur aus dem Produktcache; Verweis ist die Produkt-ID.
const CDN = 'https://tcgplayer-cdn.tcgplayer.com/product/';
const productId = /^[1-9]\d{0,11}$/;
export const tcgcsvImages: ImageSource = {
  attribution: { de: 'Bilder: TCGplayer über TCGCSV', en: 'Images: TCGplayer via TCGCSV' }, hosts: ['tcgplayer-cdn.tcgplayer.com'], minIntervalMs: 200,
  url(ref, size) { return productId.test(ref) ? `${CDN}${ref}_${size === 'small' ? '200w' : 'in_1000x1000'}.jpg` : null; },
  // Preis-Schlüssel `productId:subType` (Spec Preise §7.3) trägt die vorhandene TCGplayer-ID.
  sealed: { refFromKey(externalId) { const id = externalId.split(':')[0]; return productId.test(id) ? id : null; } },
};
const groupSchema = z.object({ groupId: z.number().int().positive(), name: z.string().min(1), abbreviation: z.string().nullish() });
const productSchema = z.object({ productId: z.number().int().positive(), name: z.string().min(1), imageUrl: z.string().nullish() });
function envelope<T>(url: string, value: unknown, row: z.ZodType<T>): T[] {
  const parsed = z.object({ success: z.literal(true), results: z.array(z.unknown()) }).safeParse(value);
  if (!parsed.success) throw new SourceFetchError('tcgcsv', url, 200, 'Ungültiger Umschlag oder Liste');
  // Einzelne ungültige Produkte fallen weg; Bilder sind kein Pflichtteil.
  return parsed.data.results.flatMap(r => { const p = row.safeParse(r); return p.success ? [p.data] : []; });
}
/** Gruppen der Kategorie, je nicht frische Gruppe eine Anfrage auf die Produktliste; nur Produkte mit Bild auf dem CDN. */
export async function* productImages(ctx: PriceGuideContext, config: Record<string, unknown>, opts: { fresh(groupId: string): boolean; limit: number }): AsyncIterable<ProductImageGroup> {
  const { categoryId } = configSchema.parse(config);
  const groupsUrl = `${BASE}/tcgplayer/${categoryId}/groups`; let loaded = 0;
  for (const group of envelope(groupsUrl, await ctx.readJson(groupsUrl), groupSchema)) {
    ctx.signal.throwIfAborted();
    if (opts.fresh(String(group.groupId))) continue;
    if (loaded++ >= opts.limit) return;
    const url = `${BASE}/tcgplayer/${categoryId}/${group.groupId}/products`;
    const products = envelope(url, await ctx.readJson(url), productSchema)
      .filter(p => p.imageUrl === `${CDN}${p.productId}_200w.jpg`).map(p => ({ ref: String(p.productId), name: p.name }));
    yield { groupId: String(group.groupId), groupName: group.name, groupCode: group.abbreviation ?? null, products };
  }
}
