import type { PriceLine } from '@/components/app/catalog-list';
import type { UserContext } from '@/core/auth/types';
import { accountCurrencies } from '@/core/pricing/currency';
import { catalogPrices } from '@/core/pricing/value';
import type { ItemPriceHistory } from '@/core/pricing/visibility';
import type { Locale } from '@/i18n/routing';
import { priceSourceNotes, type PriceSourceNote } from './collection-view';
import { gameOf, pick } from './collection-data';

/**
 * Preise einer Katalogseite (Nachtrag Katalog-Ansicht, Stufe „nur Bestand“): nur aus `catalogPrices`, also nur für (Objekt,
 * Variante) im eigenen Bestand; je Objekt die Zeilen mit Variantenname, dazu die Quellen für die Fußzeile (Spec Preise §7.7b). Je
 * Kontowährung eine eigene Zeile mit ihrem Zeichen (Plan Preise T4.7a); `currencies` filtert auch den Verlauf (`onlyCurrencies`).
 */
export async function catalogPriceLines(ctx: UserContext, gameId: string, itemIds: string[], locale: Locale): Promise<{ lines: Map<string, PriceLine[]>; notes: PriceSourceNote[]; currencies: string[] }> {
  const currencies = await accountCurrencies(ctx);
  const prices = await catalogPrices(ctx, itemIds, { currencies });
  const variants = gameOf(gameId)?.variants ?? [];
  const lines = new Map<string, PriceLine[]>();
  for (const [itemId, list] of prices) {
    lines.set(itemId, list.map(p => ({ label: p.variant ? pick(variants.find(v => v.id === p.variant)?.names ?? { de: p.variant, en: p.variant }, locale) : '', minor: p.minor, currency: p.currency })));
  }
  return { lines, notes: priceSourceNotes([...prices.values()].flat()), currencies };
}

/** Verlauf nur in Kontowährungen: ein Konto nur mit EUR sieht keine USD-Reihe. */
export function onlyCurrencies<T extends Pick<ItemPriceHistory, 'series'>>(history: T | null | undefined, currencies: readonly string[]): T | undefined {
  return history ? { ...history, series: history.series.filter(s => currencies.includes(s.currency)) } : undefined;
}
