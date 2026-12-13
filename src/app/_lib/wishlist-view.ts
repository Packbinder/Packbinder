import type { WishlistSort } from '@/core/collection/wishlist';
import type { Locale } from '@/i18n/routing';

// Parameter der Wunschliste wie im Katalog: Namen und Werte in der Sprache der Seite, intern englisch.
export type WishlistState = { page: number; game: string; sort: WishlistSort; /** Nur erreichte Zielpreise (Spec Preis-Hinweise §2). */ reached: boolean };
const NAMES = { de: { page: 'seite', game: 'spiel', sort: 'sort', reached: 'ziel' }, en: { page: 'page', game: 'game', sort: 'sort', reached: 'target' } } as const;
const SORTS = { de: { date: 'datum', name: 'name', price: 'preis' }, en: { date: 'date', name: 'name', price: 'price' } } as const;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';

/** Liest Seite, Spiel, Sortierung und Filter aus der Adresse; Ungültiges wird zum Standard. */
export function wishlistQuery(search: Record<string, string | string[] | undefined>, locale: Locale): WishlistState {
  const n = NAMES[locale];
  const sort = (Object.entries(SORTS[locale]) as [WishlistSort, string][]).find(([, v]) => v === one(search[n.sort]))?.[0];
  return { page: Math.max(1, Math.trunc(Number(one(search[n.page]))) || 1), game: one(search[n.game]).slice(0, 60), sort: sort ?? 'date', reached: one(search[n.reached]) === '1' };
}
/** Adress-Parameter für einen Zustand, ohne Standardwerte. */
export function wishlistSearch(locale: Locale, state: WishlistState): Record<string, string> {
  const n = NAMES[locale]; const out: Record<string, string> = {};
  if (state.page > 1) out[n.page] = String(state.page);
  if (state.game) out[n.game] = state.game;
  if (state.sort !== 'date') out[n.sort] = SORTS[locale][state.sort];
  if (state.reached) out[n.reached] = '1';
  return out;
}
/** Feldnamen und Werte des Filterformulars in der Sprache der Seite. */
export function wishlistFields(locale: Locale) { return { names: NAMES[locale], sorts: SORTS[locale] }; }
