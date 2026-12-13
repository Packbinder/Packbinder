import { z } from 'zod';
import type { GameModule } from '../../../src/core/modules/game-module';
import { canonicalHash, type CatalogRecord, type SourceKey } from '../../../src/core/catalog/records';
import { SourceFetchError } from '../../../src/core/catalog/fetch';
import { readNamedSingles, readProductList, productListUrl, productListSchema, namedSingleSchema, productSchema } from '../../sources/cardmarket/product-list';
import { manifest } from './manifest';
import { expansions as table } from './expansions';
// Spec Digimon und Vanguard (TCG-16): every Cardmarket single becomes a card; set and number from the code in its name, rarity and set
// names from digimoncard.io. Only `id`, `rarity` and `set_name` are read.
export const cardsUrl = 'https://digimoncard.io/api-public/search?series=Digimon%20Card%20Game';
const CODE = /\(\s*([A-Z0-9]{1,6}-\d{2,3})\)\s*$/;
/** Card code at the end of a Cardmarket name (`Agumon (BT1-010)`, `… (P-021)`); none for tokens (Spec §2.2). */
export const productCode = (name: string) => name.match(CODE)?.[1];
const cardSchema = z.object({ id: z.string().regex(/^[A-Z0-9]{1,6}-\d{2,3}$/), rarity: z.string().nullish(), set_name: z.array(z.string().min(1)).nullish() });
export type ApiCard = z.infer<typeof cardSchema>;
const KNOWN = new Set(['C', 'U', 'R', 'SR', 'SEC', 'P', 'UR']);
/**
 * Rarity in capitals (`sr` → `SR`, Spec §2.2). `Unknown`, a code missing in the API and an unknown value stay open as `?` without
 * candidates, because the API lists one entry per code; a product without code has no rarity.
 */
export function rarityOf(code: string | undefined, cards: ReadonlyMap<string, Pick<ApiCard, 'rarity'>>) {
  if (!code) return undefined;
  const value = cards.get(code)?.rarity?.trim().toUpperCase();
  return value && KNOWN.has(value) ? value : '?';
}
/**
 * Set name in rule order (Spec §2.2): 1. the table of Cardmarket names; 2. the digimoncard.io set listed for at least 60 % of the
 * expansion's distinct codes (a code in several sets votes for each), the runner-up below 90 % of it; 3. `Cardmarket <id>`.
 */
export function setName(exp: string, codes: string[], cards: ReadonlyMap<string, Pick<ApiCard, 'set_name'>>, names: Readonly<Record<string, string>> = table) {
  if (names[exp]) return { name: names[exp], origin: 'cardmarket' };
  const distinct = [...new Set(codes)]; const votes = new Map<string, number>();
  for (const code of distinct) for (const set of new Set(cards.get(code)?.set_name ?? [])) votes.set(set, (votes.get(set) ?? 0) + 1);
  const [first, second] = [...votes].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  if (first && first[1] >= .6 * distinct.length && (!second || second[1] < .9 * first[1])) return { name: first[0], origin: 'digimoncardio' };
  return { name: 'Cardmarket ' + exp, origin: 'packbinder' };
}
type Single = z.infer<typeof namedSingleSchema>;
const ID_GAME = 17;
const key = (externalId: string): SourceKey => ({ source: 'cardmarket', externalId });
export function createDigimon(names: Readonly<Record<string, string>> = table): GameModule {
  return { manifest,
    probeList: [
      { source: 'digimoncardio', url: cardsUrl, schema: z.array(cardSchema) },
      { source: 'cardmarket', url: productListUrl(ID_GAME, 'singles'), schema: productListSchema.extend({ products: namedSingleSchema.array() }) },
      { source: 'cardmarket', url: productListUrl(ID_GAME), schema: productListSchema.extend({ products: productSchema.array() }) },
    ],
    async *load(ctx): AsyncGenerator<CatalogRecord> {
      // Everything is read before the first record: without digimoncard.io the run fails and the previous state stays (Spec §2.1).
      ctx.signal.throwIfAborted();
      const parsed = z.array(cardSchema).safeParse(await ctx.fetchJson('digimoncardio', cardsUrl));
      if (!parsed.success) throw new SourceFetchError('digimoncardio', cardsUrl, 200, 'Ungültiges Katalogformat');
      const apiCards = new Map(parsed.data.map(c => [c.id, c]));
      const singles = await readNamedSingles(ctx, ID_GAME);
      const sealed = (await readProductList(ctx, ID_GAME)).filter(p => manifest.sealedCategories.map[p.categoryName]);
      const groups = new Map<string, Single[]>();
      for (const s of singles) { const exp = s.idExpansion ?? '0'; groups.set(exp, [...groups.get(exp) ?? [], s]); }
      const refresh = new Set((await ctx.known.setsToRefresh(10)).filter(k => k.source === 'cardmarket').map(k => k.externalId));
      ctx.budget?.plan([...groups.keys()].map(key));
      for (const [exp, ps] of groups) {
        const setKey = key(exp); if (ctx.budget && !ctx.budget.start(setKey)) continue;
        ctx.signal.throwIfAborted();
        const codes = ps.flatMap(p => productCode(p.name) ?? []);
        const set = setName(exp, codes, apiCards, names);
        const perCode = new Map<string, number>(); for (const c of codes) perCode.set(c, (perCode.get(c) ?? 0) + 1);
        const cards = ps.map(p => {
          const code = productCode(p.name);
          // Several products with one code in one expansion: the product ID, never a rank, so a missing product renumbers nothing.
          const number = code ? code + ((perCode.get(code) ?? 0) > 1 ? '·' + p.idProduct : '') : 'CM' + p.idProduct;
          const name = (code ? p.name.replace(CODE, '').trim() : p.name).replaceAll('""', '"') || p.name;
          return { p, number, name, rarity: rarityOf(code, apiCards) };
        });
        // The hash covers the digimoncard.io values of this set, so a new rarity or set name rewrites it.
        const detailHash = canonicalHash({ set, cards: cards.map(c => ({ id: c.p.idProduct, number: c.number, name: c.name, rarity: c.rarity ?? null })) });
        const previous = await ctx.known.setState(setKey);
        yield { type: 'set', keys: [setKey], code: 'CM' + exp, nameEn: set.name, itemCount: ps.length, detailHash, origin: { keys: 'cardmarket', code: 'packbinder', nameEn: set.origin } };
        if (previous?.status === 'complete' && previous.itemCount === ps.length && previous.detailHash === detailHash && !refresh.has(exp)) { ctx.budget?.finish(setKey); continue; }
        for (const c of cards) {
          ctx.signal.throwIfAborted();
          yield { type: 'card', setKey, number: c.number, nameEn: c.name, ...(c.rarity ? { rarity: c.rarity } : {}), variants: ['normal'], sourceKeys: [key(c.p.idProduct)],
            priceKeys: manifest.priceKeys.normal.map(rule => ({ ...rule, variant: 'normal', externalId: c.p.idProduct })),
            origin: { keys: 'cardmarket', setKey: 'packbinder', number: 'cardmarket', nameEn: 'cardmarket', ...(c.rarity ? { rarity: 'digimoncardio' } : {}), variants: 'packbinder', priceKeys: 'packbinder' } };
        }
        yield { type: 'set-complete', setKey }; ctx.budget?.finish(setKey);
      }
      // Sealed hangs at a set only with a table name: a set named by rule 2 or 3 goes into the package with keys only.
      for (const p of sealed) {
        ctx.signal.throwIfAborted();
        const setKey = p.idExpansion && groups.has(p.idExpansion) && names[p.idExpansion] ? key(p.idExpansion) : undefined;
        yield { type: 'sealed', nameEn: p.name, keys: [key(p.idProduct)], category: { source: 'cardmarket', value: p.categoryName },
          priceKeys: manifest.sealedPriceKeys.map(rule => ({ ...rule, externalId: p.idProduct })), ...(setKey ? { setKey } : {}),
          origin: { nameEn: 'cardmarket', keys: 'cardmarket', category: 'packbinder', priceKeys: 'packbinder', ...(setKey ? { setKey: 'packbinder' } : {}) } };
      }
    },
  };
}
export const digimon = createDigimon();
