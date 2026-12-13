import { z } from 'zod';
import type { CatalogRecord, SourceKey } from '../../../src/core/catalog/records';
import { canonicalHash } from '../../../src/core/catalog/records';
import { fetchRecord } from '../../../src/core/catalog/fetch-record';
import { SourceFetchError } from '../../../src/core/catalog/fetch';
import type { GameModule, LoaderContext } from '../../../src/core/modules/game-module';
import { manifest } from './manifest';
import { readSealedMapping, type SealedMapping } from './sealed-mapping';
import { tcgcsvExternalId } from '../../sources/tcgcsv/price-guide';
import { tcgdexImageRef } from '../../sources/tcgdex/images';
const id = z.union([z.string().min(1), z.number().int().positive()]).transform(String);
const briefSchema = z.object({ id: z.string().min(1), name: z.string().min(1) });
const listSchema = z.array(briefSchema);
const cardBriefSchema = briefSchema.extend({ localId: z.string() });
const setSchema = briefSchema.extend({ releaseDate: z.string().optional(), serie: z.object({ id: z.string() }), cardCount: z.object({ total: z.number().int().nonnegative() }), cards: z.array(cardBriefSchema) });
const thirdParty = z.object({ cardmarket: id.optional(), tcgplayer: id.optional() }).optional();
const cardSchema = cardBriefSchema.extend({ rarity: z.string().optional(), image: z.string().optional(), variants: z.record(z.string(), z.boolean()).default({}), thirdParty,
  variants_detailed: z.array(z.object({ type: z.string(), subtype: z.string().optional(), size: z.string().optional(), stamp: z.array(z.string()).optional(), thirdParty })).default([]) });
const productsSchema = z.object({ products: z.array(z.object({ idProduct: id, name: z.string().min(1), idExpansion: id.optional(), categoryName: z.string() })) });
async function read<T>(ctx: LoaderContext, source: string, url: string, schema: z.ZodType<T>): Promise<T> {
  const value = await ctx.fetchJson(source, url);
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new SourceFetchError(source, url, 200, `Ungültiges Katalogformat: ${parsed.error.issues.map(i => i.path.join('.')).join(', ')}`);
  return parsed.data;
}
const setKey = (externalId: string): SourceKey => ({ source: 'tcgdex', externalId });
export function pokemonWithSealedMapping(mapping?: Map<number, SealedMapping>): GameModule { return { manifest,
  // Collectr schreibt das Spiel ohne Akzent (Formatnachweis §3); Set-Namen und Nummern bleiben Hinweis (Spec Fremd-Import §1).
  imports: { collectr: { categories: ['Pokemon'], variant: raw => ({ Normal: 'normal', Holofoil: 'holo', 'Reverse Holofoil': 'reverse' } as Record<string, string>)[raw] } },
  probeList: [
    { url: 'https://api.tcgdex.net/v2/en/sets', schema: listSchema },
    { url: 'https://api.tcgdex.net/v2/de/sets', schema: listSchema },
    { source: 'cardmarket', url: 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_6.json', schema: productsSchema },
    { source: 'cardmarket', url: 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_nonsingles_6.json', schema: productsSchema },
  ], probeSampleSize: 3,
  async probeSamples(list, ctx) {
    for (const brief of (list as z.infer<typeof listSchema>).slice().reverse().slice(0, ctx.sampleSize)) {
      const set = await ctx.check({ url: `https://api.tcgdex.net/v2/en/sets/${encodeURIComponent(brief.id)}`, schema: setSchema }) as z.infer<typeof setSchema> | null;
      if (!set || manifest.excludeSets!.values.includes(set.serie.id)) continue;
      for (const card of set.cards.slice(0, ctx.sampleSize)) await ctx.check({ url: `https://api.tcgdex.net/v2/en/cards/${encodeURIComponent(card.id)}`, schema: cardSchema });
    }
  }, async *load(ctx): AsyncIterable<CatalogRecord> {
  const sealedMapping = mapping ?? new Map(readSealedMapping().map(p => [p.cm,p]));
  const en = await read(ctx, 'tcgdex', 'https://api.tcgdex.net/v2/en/sets', listSchema);
  const de = await read(ctx, 'tcgdex', 'https://api.tcgdex.net/v2/de/sets', listSchema);
  const deIds = new Set(de.map(s => s.id));
  const refresh = new Set((await ctx.known.setsToRefresh(10)).map(k => k.externalId));
  ctx.budget?.plan(en.map(s => setKey(s.id)));
  const cardSets = new Map<string, string>();
  for (const brief of en) {
    ctx.signal.throwIfAborted();
    if (ctx.budget && !ctx.budget.start(setKey(brief.id))) continue;
    const loaded = await fetchRecord(ctx, setKey(brief.id), setKey(brief.id), () => read(ctx, 'tcgdex', `https://api.tcgdex.net/v2/en/sets/${encodeURIComponent(brief.id)}`, setSchema));
    if (!loaded) continue;
    const set = loaded.value;
    // The list endpoint has no serie.id; only set details can exclude digital-only sets reliably.
    if (manifest.excludeSets!.values.includes(set.serie.id)) { ctx.log(JSON.stringify({ excludedSets: 1 })); ctx.budget?.finish(setKey(set.id)); continue; }
    let translated: z.infer<typeof setSchema> | null = null;
    if (deIds.has(set.id)) {
      const url = `https://api.tcgdex.net/v2/de/sets/${encodeURIComponent(set.id)}`;
      const loaded = await fetchRecord(ctx, setKey(set.id), setKey(set.id), () => ctx.fetchJson('tcgdex', url, { optional404: true }));
      if (!loaded) continue;
      const value = loaded.value;
      if (value !== null) {
        const result = setSchema.safeParse(value); if (!result.success) throw new SourceFetchError('tcgdex', url, 200, 'Ungültiges DE-Set'); translated = result.data;
      }
    }
    const key = setKey(set.id); const previous = await ctx.known.setState(key);
    const detailHash = canonicalHash(set.cards); const itemCount = set.cardCount.total;
    yield { type: 'set', keys: [key], code: set.id, nameEn: set.name, nameDe: translated?.name, releaseDate: set.releaseDate, itemCount, detailHash, origin: { code: 'tcgdex', keys: 'tcgdex', nameEn: 'tcgdex', ...(translated ? { nameDe: 'tcgdex' } : {}), releaseDate: 'tcgdex' } };
    const needsDetails = !previous || previous.status === 'partial' || previous.itemCount !== itemCount || previous.detailHash !== detailHash || refresh.has(set.id);
    if (!needsDetails) { ctx.budget?.finish(key); continue; }
    const deCards = new Map(translated?.cards.map(c => [c.localId, c.name]) ?? []);
    for (const briefCard of set.cards) {
      if (ctx.budget?.sourceStopped(key.source)) break;
      ctx.signal.throwIfAborted();
      const loaded = await fetchRecord(ctx, setKey(briefCard.id), key, () => ctx.fetchJson('tcgdex', `https://api.tcgdex.net/v2/en/cards/${encodeURIComponent(briefCard.id)}`, { optional404: true }));
      if (!loaded) continue;
      const value = loaded.value;
      const parsed = cardSchema.safeParse(value);
      if (value === null || !parsed.success) {
        ctx.log(JSON.stringify({ invalid: { source: 'tcgdex', externalId: briefCard.id, reason: value === null ? 'not-found' : 'schema' } }));
        continue;
      }
      const c = parsed.data;
      const variants = Object.entries(c.variants).filter(([, enabled]) => enabled).map(([variant]) => variant);
      const variantIds = new Map<string, string>(); const tcgIds = new Map<string, string>();
      for (const detail of c.variants_detailed) {
        if (detail.size && detail.size !== 'standard') continue;
        const variant = detail.stamp?.includes('1st-edition') ? 'firstEdition' : detail.type;
        // Different print subtypes are not guessed into the unlimited price key.
        if (variant !== 'firstEdition' && detail.subtype && detail.subtype !== 'unlimited') continue;
        const cm = detail.thirdParty?.cardmarket;
        if (cm && !variantIds.has(variant)) variantIds.set(variant, cm);
        const tcg = detail.thirdParty?.tcgplayer;
        if (tcg && !tcgIds.has(variant)) tcgIds.set(variant, tcg);
      }
      // USD-Schlüssel (Spec Preise §7.3): TCGplayer-ID der Variante, sonst der Karte; Untertyp aus der Tabelle des Manifests.
      const usd = (variant: string) => tcgcsvExternalId(manifest.sources.tcgcsv, variant, tcgIds.get(variant) ?? c.thirdParty?.tcgplayer);
      const baseId = c.thirdParty?.cardmarket ?? [...variantIds.entries()].find(([v]) => v !== 'firstEdition')?.[1];
      for (const cm of [baseId, ...variantIds.values()]) if (cm) cardSets.set(cm, set.id);
      const imageRef = tcgdexImageRef(c.image);
      yield { type: 'card', setKey: key, number: c.localId, nameEn: c.name, nameDe: deCards.get(c.localId), rarity: c.rarity, variants, ...(imageRef ? { imageRef } : {}),
        sourceKeys: [{ source: 'tcgdex', externalId: c.id }, ...[...new Set([baseId, ...variantIds.values()].filter((id): id is string => Boolean(id)))].map(externalId => ({ source: 'cardmarket', externalId }))],
        priceKeys: variants.flatMap(variant => (manifest.priceKeys[variant] ?? []).flatMap(rule => {
          const externalId = rule.source === 'tcgcsv' ? usd(variant) : variantIds.get(variant) ?? c.thirdParty?.cardmarket;
          return externalId ? [{ variant, ...rule, externalId }] : [];
        })),
        origin: { setKey: 'packbinder', priceKeys: 'packbinder', nameEn: 'tcgdex', number: 'tcgdex', rarity: 'tcgdex', variants: 'tcgdex', ...(deCards.has(c.localId) ? { nameDe: 'tcgdex' } : {}), keys: 'tcgdex', ...(imageRef ? { imageRef: 'tcgdex' } : {}),
          ...(variants.some(usd) ? { tcgplayerIds: 'tcgdex' } : {}) },
      };
    }
    yield { type: 'set-complete', setKey: key };
  }
  const singles = await read(ctx, 'cardmarket', 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_6.json', productsSchema);
  // Refresh selection must not choose a sealed product's set. In the runtime,
  // vote with all accepted card keys after applying this run's card batches.
  if (ctx.known.cardSets) {
    cardSets.clear();
    for (const card of await ctx.known.cardSets('cardmarket')) cardSets.set(card.externalId, card.setKey.externalId);
  }
  const votes = new Map<string, Map<string, number>>();
  for (const p of singles.products) {
    const set = cardSets.get(p.idProduct); if (!set || !p.idExpansion) continue;
    const candidates = votes.get(p.idExpansion) ?? new Map<string, number>(); candidates.set(set, (candidates.get(set) ?? 0) + 1); votes.set(p.idExpansion, candidates);
  }
  const expansions = new Map<string, string>();
  for (const [expansion, counts] of votes) {
    const ranked = [...counts].sort((a, b) => b[1] - a[1]);
    if (!ranked[1] || ranked[0][1] > ranked[1][1]) expansions.set(expansion, ranked[0][0]);
  }
  const nonsingles = await read(ctx, 'cardmarket', 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_nonsingles_6.json', productsSchema);
  for (const p of nonsingles.products) {
    ctx.signal.throwIfAborted();
    if (!manifest.sealedCategories.map[p.categoryName]) { ctx.log(JSON.stringify({ skippedCategory: 1 })); continue; }
    const setId = p.idExpansion ? expansions.get(p.idExpansion) : undefined;
    const pair = sealedMapping.get(Number(p.idProduct));
    const usd = pair && tcgcsvExternalId(manifest.sources.tcgcsv, null, pair.tcgplayer);
    yield { type: 'sealed', nameEn: p.name, category: { source: 'cardmarket', value: p.categoryName }, keys: [{ source: 'cardmarket', externalId: p.idProduct }], priceKeys: manifest.sealedPriceKeys.flatMap(rule => rule.source === 'tcgcsv' ? usd ? [{...rule, externalId:usd}] : [] : [{...rule, externalId:p.idProduct}]), ...(setId ? { setKey: setKey(setId) } : {}), origin: { ...(usd ? {tcgplayerIds:'packbinder'} : {}), nameEn: 'cardmarket', category: 'packbinder', priceKeys: 'packbinder', keys: 'cardmarket', ...(setId ? { setKey: 'packbinder' } : {}) } };
  }
} }; }
export const pokemon = pokemonWithSealedMapping();
