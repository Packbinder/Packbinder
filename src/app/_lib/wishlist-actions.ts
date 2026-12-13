'use server';
import { addMissingToWishlist, removeWish, toggleWish, updateWish } from '@/core/collection/wishlist';
import { mainCurrency } from '@/core/pricing/currency';
import { userAction } from './action';
import { parseMoney } from './collection-view';

// Wunschliste (Spec Wunschliste §1): nur über die Kern-Kommandos und den Action-Wrapper; der Kern prüft Konto, Merkmale und Grenze.
const str = (value: unknown, max = 200) => (typeof value === 'string' ? value.slice(0, max) : '');

/** Schalter im Katalog: an legt einen Wunsch ohne Merkmale an, aus entfernt alle Wünsche des Objekts. */
export const toggleWishAction = userAction(async (ctx, itemId: string) => toggleWish(ctx, str(itemId)));
/**
 * Variante, Sprache, Notiz und Zielpreis auf der Liste; leer heißt „egal“ bzw. „kein Zielpreis“. Die Notiz wird erst im Kern begrenzt, damit ihr Fehler sichtbar bleibt.
 * Das Feld der Währung gibt es nur bei mehreren zur Wahl, sonst gilt die Hauptwährung. Ohne Feld `targetPrice` bleibt der Zielpreis.
 */
export const updateWishAction = userAction(async (ctx, id: string, form: FormData) => {
  const targetMinor = form.has('targetPrice') ? parseMoney(str(form.get('targetPrice')), 'INVALID_TARGET') : undefined;
  const target = targetMinor === undefined ? {} : { targetMinor, targetCurrency: targetMinor === null ? null : str(form.get('targetCurrency')) || mainCurrency(ctx) };
  await updateWish(ctx, str(id), { variant: str(form.get('variant')) || null, language: str(form.get('language')) || null, note: str(form.get('note'), 1000) || null, ...target });
  return {};
});
export const removeWishAction = userAction(async (ctx, id: string) => { await removeWish(ctx, str(id)); return {}; });
/** „Fehlende auf die Wunschliste“ der Set-Seite (Basis oder Master). */
export const addMissingToWishlistAction = userAction(async (ctx, query: { gameId: string; setId: string; master: boolean }) =>
  addMissingToWishlist(ctx, { gameId: str(query?.gameId), setId: str(query?.setId), master: query?.master === true }));
