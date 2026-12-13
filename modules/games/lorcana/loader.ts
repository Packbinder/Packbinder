import { z } from 'zod';
import type { GameModule, LoaderContext } from '../../../src/core/modules/game-module';
import { canonicalHash, type SourceKey } from '../../../src/core/catalog/records';
import { SourceFetchError } from '../../../src/core/catalog/fetch';
import { externalId, productListSchema, productListUrl, productSchema, singleSchema, readProductList, readSingles } from '../../sources/cardmarket/product-list';
import { manifest } from './manifest';
import { tcgcsvExternalId } from '../../sources/tcgcsv/price-guide';
import { lorcanaImageRef } from '../../sources/lorcanajson/images';
const enUrl = 'https://lorcanajson.org/files/current/en/allCards.json';
// A source field that is present as null counts like a missing optional field.
const nullish = <T extends z.ZodTypeAny>(s: T) => s.nullish().transform(v => v ?? undefined);
const setSchema = z.object({ name: z.string().min(1), releaseDate: nullish(z.string()) });
const cardSchema = z.object({ id: externalId, setCode: z.string().min(1), fullName: z.string().min(1), number: nullish(z.number().int().nonnegative()), variant: nullish(z.string()), promoGrouping: nullish(z.string()), rarity: nullish(z.string()),
  foilTypes: z.array(z.string().min(1)).min(1), images: nullish(z.object({ full: nullish(z.string()), thumbnail: nullish(z.string()) })), externalLinks: nullish(z.object({ cardmarketId: nullish(externalId), tcgPlayerId: nullish(externalId) })) });
const listSchema = z.object({ sets: z.record(z.string(), z.unknown()), cards: z.array(z.unknown()) });
const deCardSchema = z.object({ id: externalId, fullName: z.string().min(1) });
const deListSchema = z.object({ cards: z.array(z.unknown()) });
const key = (externalId: string): SourceKey => ({ source: 'lorcanajson', externalId });
async function read<T>(ctx: LoaderContext, url: string, schema: z.ZodType<T>) {
  const parsed = schema.safeParse(await ctx.fetchJson('lorcanajson', url));
  if (!parsed.success) throw new SourceFetchError('lorcanajson', url, 200, 'Ungültiges Katalogformat');
  return parsed.data;
}
export const lorcana: GameModule = { manifest,
  imports: { collectr: { categories: ['Lorcana'] } },
  probeList: [
    { url: enUrl, schema: listSchema.extend({ sets: z.record(z.string(), setSchema), cards: cardSchema.array() }) },
    { url: enUrl.replace('/en/', '/de/'), schema: deListSchema.extend({ cards: deCardSchema.array() }) },
    { source: 'cardmarket', url: productListUrl(19, 'singles'), schema: productListSchema.extend({ products: singleSchema.array() }) },
    { source: 'cardmarket', url: productListUrl(19), schema: productListSchema.extend({ products: productSchema.array() }) },
  ], async *load(ctx) {
  const en = await read(ctx, enUrl, listSchema);
  // One schema-invalid set may never abort the file: it is skipped and reported like a bad card.
  const sets = new Map<string, z.infer<typeof setSchema>>();
  for (const [code, raw] of Object.entries(en.sets)) {
    const parsed = setSchema.safeParse(raw);
    if (parsed.success) sets.set(code, parsed.data);
    else ctx.log(JSON.stringify({ invalid: { source: 'lorcanajson', externalId: code, reason: 'schema' } }));
  }
  const de = await read(ctx, enUrl.replace('/en/', '/de/'), deListSchema);
  const deNames = new Map<string, string>();
  for (const raw of de.cards) {
    const parsed = deCardSchema.safeParse(raw);
    if (parsed.success) deNames.set(parsed.data.id, parsed.data.fullName);
  }
  const groups = new Map<string, z.infer<typeof cardSchema>[]>(); const counts = new Map<string, number>(); const cardSets = new Map<string, string>();
  for (const raw of en.cards) {
    ctx.signal.throwIfAborted();
    const code = (raw as { setCode?: unknown } | null)?.setCode;
    if (typeof code === 'string') counts.set(code, (counts.get(code) ?? 0) + 1);
    const parsed = cardSchema.safeParse(raw);
    if (!parsed.success || !sets.has(parsed.data.setCode)) { ctx.log(JSON.stringify({ invalid: { source: 'lorcanajson', externalId: String((raw as { id?: unknown } | null)?.id ?? 'unknown'), reason: 'schema' } })); continue; }
    const c = parsed.data; const cards = groups.get(c.setCode) ?? []; cards.push(c); groups.set(c.setCode, cards);
    if (c.externalLinks?.cardmarketId) cardSets.set(c.externalLinks.cardmarketId, c.setCode);
  }
  const refresh = new Set((await ctx.known.setsToRefresh(10)).filter(k => k.source === 'lorcanajson').map(k => k.externalId));
  ctx.budget?.plan([...sets.keys()].map(key));
  for (const [code, set] of sets) {
    if (ctx.budget && !ctx.budget.start(key(code))) continue;
    ctx.signal.throwIfAborted(); const setKey = key(code); const cards = groups.get(code) ?? [];
    const itemCount = counts.get(code) ?? 0; const detailHash = canonicalHash(cards); const previous = await ctx.known.setState(setKey);
    yield { type: 'set', keys: [setKey], code, nameEn: set.name, releaseDate: set.releaseDate, itemCount, detailHash,
      origin: { keys: 'lorcanajson', code: 'lorcanajson', nameEn: 'lorcanajson', ...(set.releaseDate ? { releaseDate: 'lorcanajson' } : {}) } };
    if (previous?.status === 'complete' && previous.itemCount === itemCount && previous.detailHash === detailHash && !refresh.has(code)) { ctx.budget?.finish(setKey); continue; }
    for (const c of cards) {
      ctx.signal.throwIfAborted();
      const cm = c.externalLinks?.cardmarketId; const nameDe = deNames.get(c.id);
      const usd = (variant: string) => tcgcsvExternalId(manifest.sources.tcgcsv, variant, c.externalLinks?.tcgPlayerId);
      const variants = [...(c.foilTypes.includes('None') ? ['normal'] : []), ...(c.foilTypes.some(f => f !== 'None') ? ['foil'] : [])];
      const number = c.number === undefined ? `ID${c.id}` : `${c.promoGrouping ? `${c.promoGrouping}-` : ''}${c.number}${c.variant ?? ''}`;
      const imageRef = lorcanaImageRef(c.images);
      yield { type: 'card', setKey, number, nameEn: c.fullName, nameDe, rarity: c.rarity, variants, ...(imageRef ? { imageRef } : {}),
        sourceKeys: [key(c.id), ...(cm ? [{ source: 'cardmarket', externalId: cm }] : [])],
        // USD-Schlüssel (Spec Preise §7.3) aus der TCGplayer-ID von LorcanaJSON.
        priceKeys: variants.flatMap(variant => manifest.priceKeys[variant].flatMap(rule => {
          const externalId = rule.source === 'tcgcsv' ? usd(variant) : cm;
          return externalId ? [{ variant, ...rule, externalId }] : [];
        })),
        origin: { setKey: 'packbinder', priceKeys: 'packbinder', keys: 'lorcanajson', number: 'lorcanajson', nameEn: 'lorcanajson', variants: 'lorcanajson', ...(nameDe ? { nameDe: 'lorcanajson' } : {}), ...(c.rarity ? { rarity: 'lorcanajson' } : {}), ...(imageRef ? { imageRef: 'lorcanajson' } : {}),
          ...(variants.some(usd) ? { tcgplayerIds: 'lorcanajson' } : {}) } };
    }
    yield { type: 'set-complete', setKey };
  }
  const votes = new Map<string, Map<string, number>>();
  for (const p of await readSingles(ctx, 19)) {
    const code = cardSets.get(p.idProduct); if (!code || !p.idExpansion) continue;
    const candidates = votes.get(p.idExpansion) ?? new Map<string, number>(); candidates.set(code, (candidates.get(code) ?? 0) + 1); votes.set(p.idExpansion, candidates);
  }
  const expansions = new Map<string, string>();
  for (const [id, counts] of votes) { const ranked = [...counts].sort((a, b) => b[1] - a[1]); if (!ranked[1] || ranked[0][1] > ranked[1][1]) expansions.set(id, ranked[0][0]); }
  for (const p of await readProductList(ctx, 19)) {
    ctx.signal.throwIfAborted();
    if (!manifest.sealedCategories.map[p.categoryName]) { ctx.log(JSON.stringify({ skippedCategory: 1 })); continue; }
    const code = p.idExpansion ? expansions.get(p.idExpansion) : undefined;
    yield { type: 'sealed', nameEn: p.name, category: { source: 'cardmarket', value: p.categoryName }, keys: [{ source: 'cardmarket', externalId: p.idProduct }],
      priceKeys: manifest.sealedPriceKeys.map(rule => ({ ...rule, externalId: p.idProduct })), ...(code ? { setKey: key(code) } : {}),
      origin: { nameEn: 'cardmarket', keys: 'cardmarket', category: 'packbinder', priceKeys: 'packbinder', ...(code ? { setKey: 'packbinder' } : {}) } };
  }
} };
