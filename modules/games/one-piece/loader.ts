import { z } from 'zod';
import type { GameModule } from '../../../src/core/modules/game-module';
import { canonicalHash, type CatalogRecord, type SourceKey } from '../../../src/core/catalog/records';
import { SourceFetchError } from '../../../src/core/catalog/fetch';
import { readNamedSingles, readProductList, productListUrl, productListSchema, namedSingleSchema, productSchema } from '../../sources/cardmarket/product-list';
import { manifest } from './manifest';
import { expansions as table } from './expansions';
// Spec One Piece mit Einzelkarten, Stufe 1 (TCG-13): every Cardmarket single becomes a card; set and number from the code in its name,
// rarity from punk-records, a copy of the official Bandai card list. Only `card_id`, `pack_id`, `rarity` and pack titles are read.
export const cardsUrl = 'https://raw.githubusercontent.com/buhbbl/punk-records/main/english/index/cards_by_id.json';
export const packsUrl = 'https://raw.githubusercontent.com/buhbbl/punk-records/main/english/packs.json';
const ID_GAME = 18;
const CODE = /\(\s*([A-Z]{1,4}\d{0,2}-\d{2,3})\)\s*$/;
/** Card code at the end of a Cardmarket name (`Roronoa Zoro (OP01-001)`, `Uta ( ST11-001)`); none for DON!! cards (Spec §2.2). */
export const productCode = (name: string) => name.match(CODE)?.[1];
const printSchema = z.object({ card_id: z.string().regex(/^[A-Z0-9]+-[A-Z0-9]+(_[a-z0-9]+)?$/i), pack_id: z.string().min(1), rarity: z.string().min(1) });
const packSchema = z.object({ id: z.string().min(1), title_parts: z.object({ title: z.string().min(1), label: z.string().min(1).nullish() }) });
export type Print = z.infer<typeof printSchema>; export type Pack = z.infer<typeof packSchema>;
// Shown rarity per punk-records value (Spec §2.2); any other value stays open.
const RARITY: Readonly<Record<string, string>> = { Leader: 'L', Common: 'C', Uncommon: 'UC', Rare: 'R', SuperRare: 'SR', SecretRare: 'SEC', Special: 'SP', TreasureRare: 'TR', Promo: 'P' };
/** One rarity for every print of the code, else open with the known candidates (`? R / SP`); undefined without code or punk-records print. */
export function rarityOf(code: string | undefined, prints: ReadonlyMap<string, Print[]>) {
  const ps = code ? prints.get(code) : undefined; if (!ps?.length) return undefined;
  const values = [...new Set(ps.map(p => p.rarity))]; const known = [...new Set(values.flatMap(v => RARITY[v] ?? []))].sort();
  return values.length === 1 && known.length === 1 ? known[0] : '?' + (known.length ? ' ' + known.join(' / ') : '');
}
/**
 * Set name in rule order (Spec §2.2): 1. the table of Cardmarket names; 2. the punk-records pack of at least 60 % of the expansion's
 * codes (by the print without suffix), the runner-up below 90 % of it, `(Non-English)` appended if all its sealed are Non-English;
 * 3. `Cardmarket <id>`. The origin decides what goes into the package.
 */
export function setName(exp: string, codes: string[], prints: ReadonlyMap<string, Print[]>, packs: Readonly<Record<string, Pack>>, nonEnglish: boolean, names: Readonly<Record<string, string>> = table) {
  if (names[exp]) return { name: names[exp], origin: 'cardmarket' };
  const distinct = [...new Set(codes)]; const votes = new Map<string, number>();
  for (const code of distinct) { const pack = prints.get(code)?.find(p => p.card_id === code)?.pack_id; if (pack) votes.set(pack, (votes.get(pack) ?? 0) + 1); }
  const [first, second] = [...votes].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const title = first && packs[first[0]]?.title_parts;
  if (title && first[1] >= .6 * distinct.length && (!second || second[1] < .9 * first[1]))
    return { name: (title.label ? `${title.title} [${title.label}]` : title.title) + (nonEnglish ? ' (Non-English)' : ''), origin: 'punkrecords' };
  return { name: 'Cardmarket ' + exp, origin: 'packbinder' };
}
type Single = z.infer<typeof namedSingleSchema>;
const key = (externalId: string): SourceKey => ({ source: 'cardmarket', externalId });
export function createOnePiece(names: Readonly<Record<string, string>> = table): GameModule {
  return { manifest, imports: { collectr: { categories: ['One Piece'] } }, // Collectr-Spalte `Category` (Formatnachweis §3, Spec Fremd-Import §2).
    probeList: [
      { source: 'punkrecords', url: cardsUrl, schema: z.record(z.string(), printSchema) },
      { source: 'punkrecords', url: packsUrl, schema: z.record(z.string(), packSchema) },
      { source: 'cardmarket', url: productListUrl(ID_GAME, 'singles'), schema: productListSchema.extend({ products: namedSingleSchema.array() }) },
      { source: 'cardmarket', url: productListUrl(ID_GAME), schema: productListSchema.extend({ products: productSchema.array() }) },
    ],
    async *load(ctx): AsyncGenerator<CatalogRecord> {
      // Everything is read before the first record: without punk-records the run fails and the previous state stays (Spec §2.1).
      ctx.signal.throwIfAborted();
      const parsedPrints = z.record(z.string(), printSchema).safeParse(await ctx.fetchJson('punkrecords', cardsUrl));
      if (!parsedPrints.success) throw new SourceFetchError('punkrecords', cardsUrl, 200, 'Ungültiges Katalogformat');
      const parsedPacks = z.record(z.string(), packSchema).safeParse(await ctx.fetchJson('punkrecords', packsUrl));
      if (!parsedPacks.success) throw new SourceFetchError('punkrecords', packsUrl, 200, 'Ungültiges Katalogformat');
      const prints = new Map<string, Print[]>();
      for (const p of Object.values(parsedPrints.data)) { const code = p.card_id.split('_')[0]; prints.set(code, [...prints.get(code) ?? [], p]); }
      const singles = await readNamedSingles(ctx, ID_GAME);
      const sealed = (await readProductList(ctx, ID_GAME)).filter(p => manifest.sealedCategories.map[p.categoryName]);
      const groups = new Map<string, Single[]>();
      for (const s of singles) { const exp = s.idExpansion ?? '0'; groups.set(exp, [...groups.get(exp) ?? [], s]); }
      const sealedOf = new Map<string, string[]>();
      for (const p of sealed) if (p.idExpansion) sealedOf.set(p.idExpansion, [...sealedOf.get(p.idExpansion) ?? [], p.name]);
      const refresh = new Set((await ctx.known.setsToRefresh(10)).filter(k => k.source === 'cardmarket').map(k => k.externalId));
      ctx.budget?.plan([...groups.keys()].map(key));
      for (const [exp, ps] of groups) {
        const setKey = key(exp); if (ctx.budget && !ctx.budget.start(setKey)) continue;
        ctx.signal.throwIfAborted();
        const codes = ps.flatMap(p => productCode(p.name) ?? []);
        const own = sealedOf.get(exp) ?? [];
        const set = setName(exp, codes, prints, parsedPacks.data, own.length > 0 && own.every(n => n.includes('(Non-English)')), names);
        const perCode = new Map<string, number>(); for (const c of codes) perCode.set(c, (perCode.get(c) ?? 0) + 1);
        const cards = ps.map(p => {
          const code = productCode(p.name);
          // Several products with one code in one expansion: the product ID, never a rank, so a missing product renumbers nothing (Befund 4).
          const number = code ? code + ((perCode.get(code) ?? 0) > 1 ? '·' + p.idProduct : '') : 'CM' + p.idProduct;
          const name = (code ? p.name.replace(CODE, '').trim() : p.name).replaceAll('""', '"') || p.name;
          return { p, number, name, rarity: rarityOf(code, prints) };
        });
        // The hash covers the punk-records values of this set, so a new rarity or pack title rewrites it.
        const detailHash = canonicalHash({ set, cards: cards.map(c => ({ id: c.p.idProduct, number: c.number, name: c.name, rarity: c.rarity ?? null })) });
        const previous = await ctx.known.setState(setKey);
        yield { type: 'set', keys: [setKey], code: 'CM' + exp, nameEn: set.name, itemCount: ps.length, detailHash, origin: { keys: 'cardmarket', code: 'packbinder', nameEn: set.origin } };
        if (previous?.status === 'complete' && previous.itemCount === ps.length && previous.detailHash === detailHash && !refresh.has(exp)) { ctx.budget?.finish(setKey); continue; }
        for (const c of cards) {
          ctx.signal.throwIfAborted();
          yield { type: 'card', setKey, number: c.number, nameEn: c.name, ...(c.rarity ? { rarity: c.rarity } : {}), variants: ['normal'], sourceKeys: [key(c.p.idProduct)],
            priceKeys: manifest.priceKeys.normal.map(rule => ({ ...rule, variant: 'normal', externalId: c.p.idProduct })),
            origin: { keys: 'cardmarket', setKey: 'packbinder', number: 'cardmarket', nameEn: 'cardmarket', ...(c.rarity ? { rarity: 'punkrecords' } : {}), variants: 'packbinder', priceKeys: 'packbinder' } };
        }
        yield { type: 'set-complete', setKey }; ctx.budget?.finish(setKey);
      }
      // Sealed hangs at a set only with a table name: a set named by rule 2 or 3 goes into the package with keys only (Befund 3).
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
export const onePiece = createOnePiece();
