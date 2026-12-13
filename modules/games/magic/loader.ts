import { z } from 'zod';
import type { GameModule, LoaderContext } from '../../../src/core/modules/game-module';
import { canonicalHash, type SourceKey } from '../../../src/core/catalog/records';
import { fetchRecord } from '../../../src/core/catalog/fetch-record';
import { SourceFetchError } from '../../../src/core/catalog/fetch';
import { externalId, productListSchema, productListUrl, productSchema, readProductList } from '../../sources/cardmarket/product-list';
import { manifest } from './manifest';
import { tcgcsvExternalId } from '../../sources/tcgcsv/price-guide';
import { scryfallImageRef } from '../../sources/mtgjson/images';
// USD-Schlüssel aus MTGJSON (Spec Preise §7.3); etched ist bei TCGplayer ein eigenes Produkt mit dem Foil-Untertyp.
const usdId = (variant: string | null, ids: z.infer<typeof identifiers>) => variant === 'etched' ? tcgcsvExternalId(manifest.sources.tcgcsv, 'foil', ids.tcgplayerEtchedProductId) : tcgcsvExternalId(manifest.sources.tcgcsv, variant, ids.tcgplayerProductId);
const briefSchema = z.object({ code: z.string().min(1), name: z.string().min(1), releaseDate: z.string().optional(), type: z.string(), isOnlineOnly: z.boolean().default(false), totalSetSize: z.number().int().nonnegative() });
const identifiers = z.object({ mcmId: externalId.optional(), mcmIdFoil: externalId.optional(), tcgplayerProductId: externalId.optional(), tcgplayerEtchedProductId: externalId.optional(), scryfallId: z.string().optional() }).default({});
const cardSchema = z.object({ uuid: z.string().min(1), number: z.string().min(1), name: z.string().min(1), rarity: z.string().optional(), finishes: z.array(z.enum(['nonfoil', 'foil', 'etched'])).min(1), identifiers,
  foreignData: z.array(z.object({ language: z.string(), name: z.string() })).default([]) });
const sealedSchema = z.object({ uuid: z.string().min(1), name: z.string().min(1), releaseDate: z.string().optional(), identifiers });
const listSchema = z.object({ data: z.array(briefSchema) });
const detailSchema = z.object({ data: z.object({ cards: z.array(z.unknown()), sealedProduct: z.array(z.unknown()).default([]) }) });
const setFilename = (code: string) => /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i.test(code) ? `${code}_` : code;
const key = (externalId: string): SourceKey => ({ source: 'mtgjson', externalId });
async function read<T>(ctx: LoaderContext, url: string, schema: z.ZodType<T>) {
  const parsed = schema.safeParse(await ctx.fetchJson('mtgjson', url));
  if (!parsed.success) throw new SourceFetchError('mtgjson', url, 200, 'Ungültiges Set-Format');
  return parsed.data;
}
export const magic: GameModule = { manifest,
  // Import aus anderen Apps (Spec Fremd-Import §2): ManaBox führt nur Magic; Set-Code und Nummer sind Scryfall-Werte und treffen den Katalog.
  // Druck: ManaBox `normal`/`foil`/`etched`; Dragon Shield `Normal`, `Etched` und jede Foil-Art (`Rainbow Foil`, `Surge Foil` …) als `foil`.
  imports: { manabox: { only: true, matchSetNumber: true, variant: raw => ({ normal: 'nonfoil', foil: 'foil', etched: 'etched' } as Record<string, string>)[raw.toLowerCase()] },
    dragonshield: { matchSetNumber: true, variant: raw => (raw.toLowerCase() === 'normal' ? 'nonfoil' : raw.toLowerCase() === 'etched' ? 'etched' : /foil/i.test(raw) ? 'foil' : undefined) } },
  probeList: [
    { url: 'https://mtgjson.com/api/v5/SetList.json', schema: listSchema },
    { source: 'cardmarket', url: productListUrl(1), schema: productListSchema.extend({ products: productSchema.array() }) },
  ], probeSampleSize: 3,
  async probeSamples(list, ctx) {
    for (const set of (list as z.infer<typeof listSchema>).data.filter(s => !s.isOnlineOnly && !manifest.excludeSets!.values.includes(s.type)).sort((a, b) => (b.releaseDate ?? '').localeCompare(a.releaseDate ?? '') || a.code.localeCompare(b.code)).slice(0, ctx.sampleSize)) {
      const url = `https://mtgjson.com/api/v5/${encodeURIComponent(setFilename(set.code))}.json`;
      const detail = await ctx.check({ url, schema: detailSchema }) as z.infer<typeof detailSchema> | null;
      if (!detail) continue;
      const fronts = detail.data.cards.map((raw, i) => ({ raw, i })).filter(({ raw }) => !(raw as { side?: unknown } | null)?.side || (raw as { side: unknown }).side === 'a');
      for (const { i } of fronts) await ctx.check({ url, path: ['data', 'cards', i], schema: cardSchema });
      for (let i = 0; i < detail.data.sealedProduct.length; i++) await ctx.check({ url, path: ['data', 'sealedProduct', i], schema: sealedSchema });
    }
  }, async *load(ctx) {
  const list = await read(ctx, 'https://mtgjson.com/api/v5/SetList.json', listSchema);
  const refresh = new Set((await ctx.known.setsToRefresh(10)).filter(k => k.source === 'mtgjson').map(k => k.externalId));
  ctx.budget?.plan(list.data.filter(s => !s.isOnlineOnly && !manifest.excludeSets!.values.includes(s.type)).map(s => key(s.code)));
  let products: Awaited<ReturnType<typeof readProductList>> | undefined;
  for (const set of list.data) {
    ctx.signal.throwIfAborted();
    if (set.isOnlineOnly || manifest.excludeSets!.values.includes(set.type)) { ctx.log(JSON.stringify({ excludedSets: 1 })); continue; }
    const setKey = key(set.code);
    if (ctx.budget && !ctx.budget.start(setKey)) continue;
    const previous = await ctx.known.setState(setKey);
    const needsDetails = !previous || previous.status === 'partial' || previous.itemCount !== set.totalSetSize || refresh.has(set.code);
    // MTGJSON suffixes filenames reserved by Windows; the set code itself stays unchanged.
    const filename = setFilename(set.code);
    const loaded = needsDetails ? await fetchRecord(ctx, setKey, setKey, () => read(ctx, `https://mtgjson.com/api/v5/${encodeURIComponent(filename)}.json`, detailSchema)) : null;
    const detail = loaded?.value ?? null;
    // A print is the front only; MTGJSON may also supply sides b through e.
    const fronts = detail?.data.cards.filter(c => !(c as { side?: unknown } | null)?.side || (c as { side: unknown }).side === 'a');
    const cards = fronts?.map(c => ({ raw: c, parsed: cardSchema.safeParse(c) }));
    const detailHash = cards ? canonicalHash(cards.map(c => c.parsed.success ? c.parsed.data : { invalid: (c.raw as { uuid?: unknown } | null)?.uuid })) : previous?.detailHash ?? undefined;
    yield { type: 'set', keys: [setKey], code: set.code, nameEn: set.name, releaseDate: set.releaseDate, itemCount: set.totalSetSize, detailHash,
      origin: { keys: 'mtgjson', code: 'mtgjson', nameEn: 'mtgjson', ...(set.releaseDate ? { releaseDate: 'mtgjson' } : {}) } };
    if (!detail) { if (!needsDetails) ctx.budget?.finish(setKey); continue; }
    for (const { raw, parsed } of cards!) {
      ctx.signal.throwIfAborted();
      if (!parsed.success) { ctx.log(JSON.stringify({ invalid: { source: 'mtgjson', externalId: String((raw as { uuid?: unknown } | null)?.uuid ?? 'unknown'), reason: 'schema' } })); continue; }
      const c = parsed.data; const cm = c.identifiers; const nameDe = c.foreignData.find(d => d.language === 'German')?.name;
      const cmIds = [...new Set([cm.mcmId, cm.mcmIdFoil].filter((id): id is string => Boolean(id)))]; const imageRef = scryfallImageRef(cm.scryfallId);
      yield { type: 'card', setKey, number: c.number, nameEn: c.name, nameDe, rarity: c.rarity, variants: [...new Set(c.finishes)], ...(imageRef ? { imageRef } : {}),
        sourceKeys: [key(c.uuid), ...cmIds.map(externalId => ({ source: 'cardmarket', externalId }))],
        priceKeys: [...new Set(c.finishes)].flatMap(variant => manifest.priceKeys[variant].flatMap(rule => {
          const externalId = rule.source === 'tcgcsv' ? usdId(variant, cm) : variant === 'nonfoil' ? cm.mcmId : cm.mcmIdFoil ?? cm.mcmId;
          return externalId ? [{ variant, ...rule, externalId }] : [];
        })), origin: { setKey: 'packbinder', priceKeys: 'packbinder', keys: 'mtgjson', number: 'mtgjson', nameEn: 'mtgjson', variants: 'mtgjson', ...(nameDe !== undefined ? { nameDe: 'mtgjson' } : {}), ...(c.rarity ? { rarity: 'mtgjson' } : {}), ...(imageRef ? { imageRef: 'mtgjson' } : {}),
          ...(c.finishes.some(v => usdId(v, cm)) ? { tcgplayerIds: 'mtgjson' } : {}) } };
    }
    if (detail.data.sealedProduct.length) products ??= await readProductList(ctx, 1);
    for (const raw of detail.data.sealedProduct) {
      ctx.signal.throwIfAborted(); const parsed = sealedSchema.safeParse(raw);
      if (!parsed.success) { ctx.log(JSON.stringify({ invalid: { source: 'mtgjson', externalId: String((raw as { uuid?: unknown } | null)?.uuid ?? 'unknown'), reason: 'schema' } })); continue; }
      if (!parsed.data.identifiers.mcmId) { ctx.log(JSON.stringify({ skippedNoKey: 1 })); continue; }
      const p = parsed.data; const cmId = p.identifiers.mcmId!; const product = products?.find(p => p.idProduct === cmId);
      if (!product) { ctx.log(JSON.stringify({ invalid: { source: 'cardmarket', externalId: cmId, reason: 'not-found' } })); continue; }
      if (!manifest.sealedCategories.map[product.categoryName]) { ctx.log(JSON.stringify({ skippedCategory: 1 })); continue; }
      yield { type: 'sealed', setKey, nameEn: p.name, releaseDate: p.releaseDate, keys: [key(p.uuid), { source: 'cardmarket', externalId: cmId }], category: { source: 'cardmarket', value: product.categoryName },
        priceKeys: manifest.sealedPriceKeys.flatMap(rule => { const externalId = rule.source === 'tcgcsv' ? usdId(null, p.identifiers) : cmId; return externalId ? [{ ...rule, externalId }] : []; }),
        origin: { setKey: 'packbinder', keys: 'mtgjson', nameEn: 'mtgjson', category: 'packbinder', priceKeys: 'packbinder', ...(p.releaseDate ? { releaseDate: 'mtgjson' } : {}), ...(usdId(null, p.identifiers) ? { tcgplayerIds: 'mtgjson' } : {}) } };
    }
    yield { type: 'set-complete', setKey };
  }
} };
