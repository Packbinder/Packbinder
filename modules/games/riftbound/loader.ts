import { z } from 'zod';
import type { GameModule, LoaderContext } from '../../../src/core/modules/game-module';
import { canonicalHash, type CatalogRecord, type SourceKey } from '../../../src/core/catalog/records';
import { SourceFetchError } from '../../../src/core/catalog/fetch';
import { readNamedSingles, productListUrl, productListSchema, namedSingleSchema, productSchema } from '../../sources/cardmarket/product-list';
import { createSealedModule } from '../_sealed/create-sealed-module';
import { manifest } from './manifest';
import { expansions } from './expansions';
import overrides from './cardmarket-overrides.json';
// Spec Riftbound mit Einzelkarten (TCG-13): prints from Riot's card gallery, matched to Cardmarket singles; sealed unchanged.
// One large page: offset pages over the server-filtered list repeat and skip prints (measured with 200 per page).
const LIMIT = 2000;
export const GALLERY_PAGE = LIMIT;
export const galleryUrl = (from: number) => `https://content.publishing.riotgames.com/publishing-content/v2.0/public/channel/riftbound_website/list/riftbound_gallery_cards?locale=en_US&from=${from}&limit=${LIMIT}`;
const key = (externalId: string): SourceKey => ({ source: 'riotgallery', externalId });
const printSchema = z.object({
  id: z.string().min(1), name: z.string().min(1), subtitle: z.string().nullish(), publicCode: z.string().regex(/^[A-Z]+-[^/\s]+(\/\d+)?$/),
  set: z.object({ value: z.object({ id: z.string().regex(/^[A-Z]+$/), label: z.string().min(1) }) }),
  rarity: z.object({ value: z.object({ id: z.string().min(1), label: z.string().min(1) }) }),
  cardType: z.object({ type: z.array(z.object({ id: z.string() })) }), tags: z.object({ tags: z.array(z.string()) }).optional(),
}).refine(p => p.publicCode.startsWith(p.set.value.id + '-'), 'publicCode outside its set');
const pageSchema = z.object({ data: z.array(z.unknown()), metadata: z.object({ totalItems: z.number().int().nonnegative() }) });
export type Print = { id: string; publicCode: string; name: string; subtitle?: string | null; tags?: string[]; legend: boolean; set: { id: string; label: string }; rarity: string };
type Single = z.infer<typeof namedSingleSchema>;
// Cardmarket and the gallery differ in apostrophes, dashes and case (`Kai'Sa`/`Kai’Sa`).
export const normalizeName = (s: string) => s.normalize('NFKC').replace(/[‐‑‒–—−]/g, '-').replace(/[‘’ʼ]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();
/** Names in rule order (Spec §2.3, rule 2): `name, subtitle`; legends `tag, name`; fallback `name`. The first is the display name. */
export function printNames(p: Pick<Print, 'name' | 'subtitle' | 'tags' | 'legend'>) {
  const tag = p.tags?.[0];
  const primary = p.subtitle ? `${p.name}, ${p.subtitle}` : p.legend && tag ? `${tag}, ${p.name}` : p.name;
  return primary === p.name ? [primary] : [primary, p.name];
}
/** Number from the public code without `/total`: `OGN-030`, `OGN-030a`, `OGN-301*`, `RAD-R01a`. */
export const printNumber = (p: Pick<Print, 'publicCode'>) => p.publicCode.split('/')[0];
/**
 * Rules 1–5 of the spec. Groups are (set, name) over all prints and all products, determined before any override (review PR #129):
 * only a group with exactly one print and exactly one product is matched automatically. `trust` limits that: `all` for a complete
 * load, `normal` for a load whose only flaw is an unexplained gap against `totalItems` (then only normal prints, Entscheid Orchestrator),
 * `none` for an invalid print, an empty page or a changing total.
 * Overrides (with evidence) assign within any group. Several prints or products per name are never paired by order or price
 * (Entscheid Orchestrator). Returns print → product and, per print of a several-print group, the products it must release.
 */
export function matchSingles(prints: Print[], singles: Single[], ctx: Pick<LoaderContext, 'log'>, corrections: Record<string, string | null> = overrides, trust: 'all' | 'normal' | 'none' = 'all') {
  const log = (event: string, value: unknown) => ctx.log(JSON.stringify({ [event]: value }));
  const mapping = new Map<string, string>(); const released = new Map<string, string[]>();
  const products = new Map(singles.map(p => [p.idProduct, p]));
  const duplicateProducts = new Set(singles.filter((p, i) => singles.findIndex(q => q.idProduct === p.idProduct) !== i).map(p => p.idProduct));
  const targets = new Map<string, number>();
  for (const target of Object.values(corrections)) if (target !== null) targets.set(target, (targets.get(target) ?? 0) + 1);
  const touched = new Set<string>(); const claimed = new Set<string>(); let applied = 0;
  for (const [id, target] of Object.entries(corrections)) {
    if (!products.has(id)) continue;
    touched.add(id);
    if (target === null) { applied++; continue; }
    if (!prints.some(p => p.id === target) || targets.get(target) !== 1) { log('invalidOverride', id); continue; }
    claimed.add(target); mapping.set(target, id); applied++;
  }
  if (applied) log('overrides', applied);
  const groups = new Map<string, Single[]>(); const unmapped = new Set<string>();
  for (const p of singles) {
    const code = p.idExpansion ? expansions[p.idExpansion] : undefined;
    if (!code) { if (!unmapped.has(p.idExpansion ?? '')) { log('unmappedExpansion', p.idExpansion); unmapped.add(p.idExpansion ?? ''); } continue; }
    const group = code + '\0' + normalizeName(p.name); groups.set(group, [...groups.get(group) ?? [], p]);
  }
  // Each print belongs to the first of its names that Cardmarket has in the same set.
  const byGroup = new Map<string, Print[]>(); let fallback = 0;
  for (const p of prints) {
    const names = printNames(p); const hit = names.findIndex(n => groups.has(p.set.id + '\0' + normalizeName(n)));
    if (hit < 0) continue; if (hit > 0) fallback++;
    const group = p.set.id + '\0' + normalizeName(names[hit]); byGroup.set(group, [...byGroup.get(group) ?? [], p]);
  }
  if (fallback) log('fallbackName', fallback);
  const unmatched: string[] = []; const ambiguous: string[] = []; let unproven = 0;
  for (const [group, ps] of groups) {
    const candidates = byGroup.get(group) ?? [];
    if (!candidates.length) { unmatched.push(...ps.map(p => p.idProduct)); continue; }
    if (candidates.length !== 1 || ps.length !== 1) {
      // Several prints or products are never proof of identity; every print releases the group's products it does not hold by override.
      ambiguous.push(...ps.map(p => p.idProduct));
      for (const c of candidates) released.set(c.id, [...new Set(ps.map(p => p.idProduct))].filter(id => mapping.get(c.id) !== id));
      continue;
    }
    if (touched.has(ps[0].idProduct) || claimed.has(candidates[0].id)) continue;
    if (trust === 'none' || (trust === 'normal' && !isNormalPrint(candidates[0]))) { unproven++; continue; }
    mapping.set(candidates[0].id, ps[0].idProduct);
  }
  if (unmatched.length) log('unmatched', unmatched);
  if (ambiguous.length) log('ambiguous', ambiguous);
  if (unproven) log('unprovenComplete', unproven);
  for (const [id, product] of mapping) if (duplicateProducts.has(product)) { mapping.delete(id); log('duplicateProduct', product); }
  const assigned = new Set(mapping.values()); log('skippedNoKey', singles.filter(p => !assigned.has(p.idProduct)).length);
  return { mapping, released };
}
/**
 * Normal print: number without `a` suffix and without `*` (`OGN-030`, `RAD-R01`, `UNL-T04`), never Showcase/Alternate Art or Signature.
 * The gallery announces more entries than it delivers (measured 1,416 against 1,408, also in one page) and does not say which are
 * missing; a missing normal print would leave its `a` or `*` print alone in its group. Residual risk with a gap: Cardmarket may list
 * only the special version of a name whose normal print is the one present (Nachweis Riftbound, „Lücke“).
 */
export const isNormalPrint = (p: Pick<Print, 'publicCode'>) => !/(\d)a$|\*$/.test(printNumber(p));
export function createRiftbound(corrections: Record<string, string | null> = overrides): GameModule {
  const sealed = createSealedModule(manifest);
  // Products named in an override must not stay on another print: the apply step releases them (Spec §2.3, rule 4, Befund 2).
  const overridden = Object.keys(corrections);
  const targets = new Set(Object.values(corrections).filter((t): t is string => t !== null));
  return { manifest,
    probeList: [
      { source: 'riotgallery', url: galleryUrl(0), schema: pageSchema.extend({ data: printSchema.array() }) },
      { source: 'cardmarket', url: productListUrl(22, 'singles'), schema: productListSchema.extend({ products: namedSingleSchema.array() }) },
      { source: 'cardmarket', url: productListUrl(22), schema: productListSchema.extend({ products: productSchema.array() }) },
    ],
    async *load(ctx): AsyncGenerator<CatalogRecord> {
      const prints = new Map<string, Print>(); let partial = false; let total = 0; // `partial`: invalid print, empty page or changing total
      const invalid = (id: unknown) => { ctx.log(JSON.stringify({ invalid: { source: 'riotgallery', externalId: String(id ?? 'unknown'), reason: 'schema' } })); partial = true; };
      for (let from = 0; from === 0 || from < total; from += LIMIT) {
        ctx.signal.throwIfAborted();
        const parsed = pageSchema.safeParse(await ctx.fetchJson('riotgallery', galleryUrl(from)));
        if (!parsed.success) throw new SourceFetchError('riotgallery', galleryUrl(from), 200, 'Ungültiges Katalogformat');
        if (from > 0 && parsed.data.metadata.totalItems !== total) partial = true;
        total = from === 0 ? parsed.data.metadata.totalItems : total;
        if (!parsed.data.data.length) { partial = true; break; }
        for (const raw of parsed.data.data) {
          const p = printSchema.safeParse(raw);
          if (!p.success) { invalid((raw as { id?: unknown } | null)?.id); continue; }
          // A print repeated at a page border is the same print.
          if (prints.has(p.data.id)) continue;
          prints.set(p.data.id, { id: p.data.id, publicCode: p.data.publicCode, name: p.data.name, subtitle: p.data.subtitle, tags: p.data.tags?.tags,
            legend: p.data.cardType.type.some(t => t.id === 'legend'), set: { id: p.data.set.value.id, label: p.data.set.value.label }, rarity: p.data.rarity.value.label });
        }
      }
      const gap = total - prints.size > 0; const trust = partial ? 'none' : gap ? 'normal' : 'all';
      // An unexplained gap never completes a set; automatic keys then only for normal prints.
      partial ||= gap;
      if (partial) ctx.log(JSON.stringify({ partial: 1, announced: total, delivered: prints.size, trust }));
      const all = [...prints.values()];
      const { mapping, released } = matchSingles(all, await readNamedSingles(ctx, 22), ctx, corrections, trust);
      const withdrawn = (id: string) => [...new Set([...overridden, ...released.get(id) ?? []])].filter(p => mapping.get(id) !== p).sort().map(externalId => ({ source: 'cardmarket', externalId }));
      // Prints that receive an override key come last, so a moved key is released before it is taken (one sync instead of two).
      const last = (p: Print) => Number(targets.has(p.id));
      const groups = new Map<string, Print[]>();
      for (const p of [...all].sort((a, b) => last(a) - last(b))) groups.set(p.set.id, [...groups.get(p.set.id) ?? [], p]);
      const order = [...groups.entries()].sort(([, a], [, b]) => Number(a.some(p => targets.has(p.id))) - Number(b.some(p => targets.has(p.id))));
      const refresh = new Set((await ctx.known.setsToRefresh(10)).filter(k => k.source === 'riotgallery').map(k => k.externalId));
      ctx.budget?.plan(order.map(([code]) => key(code)));
      for (const [code, cards] of order) {
        const setKey = key(code); if (ctx.budget && !ctx.budget.start(setKey)) continue;
        ctx.signal.throwIfAborted();
        // Include mapping and releases so a corrected override refreshes otherwise unchanged source data.
        const detailHash = canonicalHash(cards.map(p => ({ ...p, cm: mapping.get(p.id), withdrawn: withdrawn(p.id) }))); const previous = await ctx.known.setState(setKey);
        yield { type: 'set', keys: [setKey], code, nameEn: cards[0].set.label, itemCount: cards.length, detailHash, origin: { keys: 'riotgallery', code: 'riotgallery', nameEn: 'riotgallery' } };
        if (!partial && previous?.status === 'complete' && previous.itemCount === cards.length && previous.detailHash === detailHash && !refresh.has(code)) { ctx.budget?.finish(setKey); continue; }
        for (const p of cards) {
          ctx.signal.throwIfAborted(); const cm = mapping.get(p.id); const release = withdrawn(p.id);
          yield { type: 'card', setKey, number: printNumber(p), nameEn: printNames(p)[0], rarity: p.rarity, variants: ['normal'],
            sourceKeys: [key(p.id), ...(cm ? [{ source: 'cardmarket', externalId: cm }] : [])],
            priceKeys: cm ? manifest.priceKeys.normal.map(rule => ({ ...rule, variant: 'normal', externalId: cm })) : [], ...(release.length ? { withdrawnKeys: release } : {}),
            origin: { keys: 'riotgallery', setKey: 'packbinder', priceKeys: 'packbinder', number: 'riotgallery', nameEn: 'riotgallery', rarity: 'riotgallery', variants: 'riotgallery' } };
        }
        if (!partial) yield { type: 'set-complete', setKey };
      }
      yield* sealed.load(ctx);
    },
  };
}
export const riftbound = createRiftbound();
