import { ulid } from 'ulidx';
import { and, eq } from 'drizzle-orm';
import type { UserContext } from '../auth/types';
import { resolveCatalogIdSync } from '../catalog/ids';
import { CATALOG_PAGE_SIZE, missingCards, type Page } from '../catalog/repo/browse';
import { catalogGame, catalogItem } from '../db/schema/catalog';
import { availableCurrencies, accountCurrenciesSync, mainCurrency } from '../pricing/currency';
import { admittedCatalogUnitsSync, type AdmittedUnit, type PriceOpts } from '../pricing/value';
import type { Locale } from '@/i18n/routing';
import { WISHLIST_MAX } from '../exchange/format';
import { collectionTransaction } from './transaction';
import { fail, gameManifest } from './rules';
import * as repo from './repo/wishlist';

export { WISHLIST_MAX };
const NOTE_MAX = 200;
const TARGET_MAX = 10_000_000;
export type WishInput = { itemId: string; variant?: string | null; language?: string | null; note?: string | null };

function validNote(note: string | null | undefined): string | null {
  const text = note?.trim() ?? '';
  if (text.length > NOTE_MAX) fail('INVALID_WISH_NOTE');
  return text || null;
}
// Nur aktive Katalogobjekte eingeschalteter Spiele, Aliase aufgelöst; eigene Produkte (`u_`) stehen nicht im Katalog (Spec §1).
function catalogObject(ctx: UserContext, itemId: string) {
  const db = ctx.db!; const id = resolveCatalogIdSync(db, itemId);
  const item = id ? db.select({ item: catalogItem }).from(catalogItem).innerJoin(catalogGame, and(eq(catalogGame.id, catalogItem.gameId), eq(catalogGame.enabled, true)))
    .where(and(eq(catalogItem.id, id), eq(catalogItem.status, 'active'))).get()?.item : undefined;
  return item ?? fail('NOT_FOUND');
}
function validTraits(item: typeof catalogItem.$inferSelect, input: { variant?: string | null; language?: string | null }): repo.WishTraits {
  const variant = input.variant || null; const language = input.language || null;
  if (variant !== null && (item.kind !== 'card' || !item.variants?.includes(variant))) fail('INVALID_VARIANT');
  const languages = item.languages?.length ? item.languages : gameManifest(item.gameId).languages;
  if (language !== null && !languages.includes(language)) fail('INVALID_LANGUAGE');
  return { variant, language };
}
// Zielpreis (Spec Preis-Hinweise §2): nur zusammen. Ohne Angabe bleibt der gespeicherte; eine Währung, die das Konto nicht mehr führt, darf nur der Wunsch behalten, der sie schon hat.
function validTarget(ctx: UserContext, wish: repo.WishRow, input: { targetMinor?: number | null; targetCurrency?: string | null }): { targetMinor: number | null; targetCurrency: string | null } {
  if (input.targetMinor === undefined && input.targetCurrency === undefined) return { targetMinor: wish.targetMinor, targetCurrency: wish.targetCurrency };
  const targetMinor = input.targetMinor ?? null; const targetCurrency = input.targetCurrency ?? null;
  if (targetMinor === null && targetCurrency === null) return { targetMinor, targetCurrency };
  if (targetMinor === null || targetCurrency === null || !Number.isInteger(targetMinor) || targetMinor < 1 || targetMinor > TARGET_MAX) fail('INVALID_TARGET');
  if (targetCurrency !== wish.targetCurrency && !accountCurrenciesSync(ctx).includes(targetCurrency)) fail('INVALID_CURRENCY');
  return { targetMinor, targetCurrency };
}
function ensureRoom(ctx: UserContext, wanted = 1): void {
  if (repo.wishlistCount(ctx) + wanted > WISHLIST_MAX) fail('WISHLIST_FULL');
}
/** Legt einen Wunsch an; eine Dublette liefert den vorhandenen (`created: false`). */
export async function addWish(ctx: UserContext, input: WishInput): Promise<{ created: boolean; wish: repo.WishRow }> {
  return collectionTransaction(ctx, scoped => {
    const item = catalogObject(scoped, input.itemId); const traits = validTraits(item, input); const note = validNote(input.note);
    const existing = repo.findWish(scoped, { itemId: item.id, ...traits });
    if (existing) return { created: false, wish: existing };
    ensureRoom(scoped);
    const id = ulid();
    repo.insertWish(scoped, { id, itemId: item.id, ...traits, note, createdAt: new Date().toISOString() });
    return { created: true, wish: repo.wishRow(scoped, id)! };
  });
}
export async function updateWish(ctx: UserContext, id: string, patch: { variant: string | null; language: string | null; note: string | null; targetMinor?: number | null; targetCurrency?: string | null }): Promise<repo.WishRow> {
  return collectionTransaction(ctx, scoped => {
    const wish = repo.wishRow(scoped, id) ?? fail('NOT_FOUND');
    const item = scoped.db!.select().from(catalogItem).where(eq(catalogItem.id, wish.itemId)).get() ?? fail('NOT_FOUND');
    const traits = validTraits(item, patch); const twin = repo.findWish(scoped, { itemId: wish.itemId, ...traits });
    if (twin && twin.id !== id) fail('WISH_EXISTS');
    repo.updateWishRow(scoped, id, { ...traits, note: validNote(patch.note), ...validTarget(scoped, wish, patch) });
    return repo.wishRow(scoped, id)!;
  });
}
export async function removeWish(ctx: UserContext, id: string): Promise<void> {
  collectionTransaction(ctx, scoped => { if (!repo.deleteWishRow(scoped, id)) fail('NOT_FOUND'); });
}
/** Schalter im Katalog: ohne Wunsch legt er einen ohne Merkmale an, sonst entfernt er alle Wünsche des Objekts. */
export async function toggleWish(ctx: UserContext, itemId: string): Promise<{ wished: boolean }> {
  return collectionTransaction(ctx, scoped => {
    const item = catalogObject(scoped, itemId);
    if (repo.deleteWishesOfItem(scoped, item.id)) return { wished: false };
    ensureRoom(scoped);
    repo.insertWish(scoped, { id: ulid(), itemId: item.id, variant: null, language: null, note: null, createdAt: new Date().toISOString() });
    return { wished: true };
  });
}
/**
 * „Fehlende auf die Wunschliste“ (Spec Wunschliste §1), eine Transaktion: Basis legt je ganz fehlender Karte einen Wunsch ohne Variante an und lässt jede Karte mit
 * irgendeinem Wunsch aus. Master legt je fehlender Variante einen an und ersetzt dabei einen Wunsch ohne Merkmale, Notiz und Zielpreis, damit die Summe die Karte nicht doppelt zählt;
 * Wünsche mit Notiz, Sprache oder Zielpreis bleiben. Über die Grenze hinaus wird nichts angelegt, `capped` zählt den Rest; ein ersetzter Wunsch gibt seinen Platz frei.
 */
export async function addMissingToWishlist(ctx: UserContext, query: { gameId: string; setId: string; master: boolean }): Promise<{ added: number; capped: number }> {
  return collectionTransaction(ctx, scoped => {
    const missing = missingCards(scoped, query);
    const existing = repo.wishRowsOfItems(scoped, missing.map(card => card.id));
    let room = Math.max(0, WISHLIST_MAX - repo.wishlistCount(scoped)); let capped = 0;
    const createdAt = new Date().toISOString(); const added: repo.NewWish[] = [];
    const add = (itemId: string, variant: string | null) => added.push({ id: ulid(), itemId, variant, language: null, note: null, createdAt });
    for (const card of missing) {
      const own = existing.filter(w => w.itemId === card.id);
      if (!query.master) {
        if (own.length) continue;
        if (room > 0) { add(card.id, null); room--; } else capped++;
        continue;
      }
      const wanted = card.variants.filter(v => !own.some(w => w.variant === v));
      const plain = own.find(w => w.variant === null && w.language === null && w.note === null && w.targetMinor === null);
      const fits = Math.min(wanted.length, room + (plain ? 1 : 0));
      capped += wanted.length - fits;
      if (!fits) continue;
      if (plain) { repo.deleteWishRow(scoped, plain.id); room++; }
      for (const variant of wanted.slice(0, fits)) add(card.id, variant);
      room -= fits;
    }
    repo.insertWishes(scoped, added);
    return { added: added.length, capped };
  });
}
export const WISHLIST_SORTS = ['date', 'name', 'price'] as const;
export type WishlistSort = (typeof WISHLIST_SORTS)[number];
export type WishPrice = AdmittedUnit & { /** Variante des Preises; `''` bei Sealed. */ variant: string };
/** Zielpreis einer Zeile: `priceMinor` ist der Zeilenpreis in der Währung des Ziels, ohne Preis `null`, nie 0. */
export type WishTarget = { minor: number; currency: string; priceMinor: number | null; reached: boolean };
export type WishlistRow = Omit<ReturnType<typeof repo.wishlistRows>[number], 'owned'> & { owned: boolean; prices: Record<string, WishPrice>; target: WishTarget | null };
export type WishlistTotal = { minor: number | null; priced: number; unpriced: number };
export type WishlistView = Page<WishlistRow> & { totals: Record<string, WishlistTotal>; currencies: string[]; sources: { source: string; currency: string; priceDay: string | null }[]; games: string[]; /** `false` bei Hobby: keine Preise fremder Objekte, also auch kein Hinweis zum Zielpreis. */ catalogPrices: boolean };
type RawWish = ReturnType<typeof repo.wishlistRows>[number];
type Units = ReturnType<typeof admittedCatalogUnitsSync>;
const variantsOf = (row: RawWish) => (row.kind === 'sealed' ? [''] : row.variant !== null ? [row.variant] : row.variants ?? []);
const combosOf = (rows: RawWish[]) => [...new Map(rows.flatMap(row => variantsOf(row).map(variant => [`${row.itemId}\t${variant}`, { gameId: row.gameId, kind: row.kind, itemId: row.itemId, variant }] as const))).values()];
/** Zeilenpreis: gewählte Variante genau deren Preis, sonst der niedrigste; ohne Preis `null`. */
function rowPrice(units: Units, row: RawWish, currency: string): WishPrice | null {
  let price: WishPrice | null = null;
  for (const variant of variantsOf(row)) {
    const unit = units?.get(`${row.itemId}\t${variant}`)?.get(currency);
    if (unit && (!price || unit.minor < price.minor)) price = { ...unit, variant };
  }
  return price;
}
/**
 * Die Liste einer Seite samt Summen über die ganze Filterauswahl. Preise nur über den Summenmodus (zugelassene Werte): gewählte Variante genau
 * deren Preis, sonst der niedrigste je Währung; bei Hobby keine Preise. Sprache ändert den Preis nicht (Spec Wunschliste „Preise“).
 * `reached` zeigt nur Zielpreise, die erreicht sind (Spec Preis-Hinweise §2); die Währung des Ziels zählt auch, wenn das Konto sie nicht mehr führt.
 */
export async function wishlistView(ctx: UserContext, query: { gameId?: string; sort?: WishlistSort; page?: number; locale?: Locale; reached?: boolean }, opts: PriceOpts = {}): Promise<WishlistView> {
  return collectionTransaction(ctx, scoped => {
    const raw = repo.wishlistRows(scoped, { gameId: query.gameId });
    const offered = availableCurrencies(scoped.db!); const currencies = accountCurrenciesSync(scoped).filter(c => offered.includes(c));
    const units = admittedCatalogUnitsSync(scoped, combosOf(raw), [...new Set([...currencies, ...raw.flatMap(row => row.targetCurrency ?? [])])], opts);
    const targetOf = (row: RawWish): WishTarget | null => {
      if (row.targetMinor === null || row.targetCurrency === null) return null;
      const price = rowPrice(units, row, row.targetCurrency);
      return { minor: row.targetMinor, currency: row.targetCurrency, priceMinor: price?.minor ?? null, reached: !!price && price.minor <= row.targetMinor };
    };
    const selected = query.reached ? raw.filter(row => targetOf(row)?.reached) : raw;
    const totals = Object.fromEntries(currencies.map(c => [c, { minor: null, priced: 0, unpriced: 0 } as WishlistTotal]));
    const sources: WishlistView['sources'] = [];
    const cite = (price: WishPrice, currency: string) => {
      const known = sources.find(s => s.source === price.source);
      if (!known) sources.push({ source: price.source, currency, priceDay: price.priceDay });
      else if (price.priceDay && (!known.priceDay || price.priceDay > known.priceDay)) known.priceDay = price.priceDay;
    };
    const rows = selected.map((row): WishlistRow => {
      const prices: Record<string, WishPrice> = {};
      for (const currency of currencies) {
        const price = rowPrice(units, row, currency); const total = totals[currency];
        if (!price) { total.unpriced++; continue; }
        prices[currency] = price;
        total.minor = (total.minor ?? 0) + price.minor; total.priced++;
        cite(price, currency);
      }
      // Der Preis zum Ziel steht auch an der Zeile, wenn das Konto die Währung nicht mehr führt; dann gehört seine Quelle in die Fußzeile.
      if (row.targetCurrency !== null && !currencies.includes(row.targetCurrency)) { const price = rowPrice(units, row, row.targetCurrency); if (price) cite(price, row.targetCurrency); }
      return { ...row, owned: !!row.owned, prices, target: targetOf(row) };
    });
    const name = (row: WishlistRow) => (query.locale === 'de' ? row.nameDe ?? row.nameEn : row.nameEn);
    const byName = (a: WishlistRow, b: WishlistRow) => name(a).localeCompare(name(b), query.locale);
    const main = mainCurrency(scoped);
    if (query.sort === 'name') rows.sort(byName);
    if (query.sort === 'price') rows.sort((a, b) => (b.prices[main]?.minor ?? -1) - (a.prices[main]?.minor ?? -1) || byName(a, b));
    const pages = Math.max(1, Math.ceil(rows.length / CATALOG_PAGE_SIZE)); const page = Math.min(Math.max(1, Math.trunc(query.page ?? 1)), pages);
    return { rows: rows.slice((page - 1) * CATALOG_PAGE_SIZE, page * CATALOG_PAGE_SIZE), total: rows.length, page, pages, pageSize: CATALOG_PAGE_SIZE,
      totals, currencies, sources, games: repo.wishlistGames(scoped), catalogPrices: units !== null };
  });
}
/** Erreichter Zielpreis für die Hinweis-Seite und die Kachel (Spec Preis-Hinweise §2). */
export type ReachedWish = Pick<RawWish, 'id' | 'itemId' | 'gameId' | 'kind' | 'number' | 'nameEn' | 'nameDe' | 'setNameEn' | 'setNameDe' | 'setCode' | 'variant'> & { targetMinor: number; currency: string; priceMinor: number; source: string; priceDay: string | null };
/** Nur Wünsche mit Zielpreis, in der Transaktion des Aufrufers; ohne solche liest sie keinen Preis. */
export function reachedWishTargetsSync(ctx: UserContext, opts: PriceOpts = {}): ReachedWish[] {
  const raw = repo.wishlistRows(ctx, { withTarget: true });
  if (!raw.length) return [];
  const units = admittedCatalogUnitsSync(ctx, combosOf(raw), [...new Set(raw.flatMap(row => row.targetCurrency ?? []))], opts);
  return raw.flatMap((row): ReachedWish[] => {
    const price = rowPrice(units, row, row.targetCurrency!);
    if (!price || price.minor > row.targetMinor!) return [];
    const { id, itemId, gameId, kind, number, nameEn, nameDe, setNameEn, setNameDe, setCode, variant } = row;
    return [{ id, itemId, gameId, kind, number, nameEn, nameDe, setNameEn, setNameDe, setCode, variant, targetMinor: row.targetMinor!, currency: row.targetCurrency!, priceMinor: price.minor, source: price.source, priceDay: price.priceDay }];
  });
}
