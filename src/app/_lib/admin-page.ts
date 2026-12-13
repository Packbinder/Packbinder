import { notFound } from 'next/navigation';
import type { Locale } from '@/i18n/routing';
import { gameOf, pick } from './collection-data';
import { requirePageUser } from './session';

/**
 * Verwaltung (Spec §8.5, Plan M5 C2): nur für Admins, sonst 404. Gelesen wird über die Kern-Funktionen, die die Rolle in der
 * Datenbank prüfen; geschrieben ausschließlich über die Actions in `admin-actions.ts`. Gilt für jeden Unter-Tab.
 */
export async function requireAdminPage(locale: Locale) {
  const ctx = await requirePageUser(locale);
  if (ctx.role !== 'admin') notFound();
  return ctx;
}

export function gameNameIn(locale: Locale) {
  return (id: string) => { const game = gameOf(id); return game ? pick(game.names, locale) : id; };
}

export type Search = Promise<Record<string, string | string[] | undefined>>;
export const pageParam = (value: string | string[] | undefined) => { const n = Number(Array.isArray(value) ? value[0] : value); return Number.isSafeInteger(n) && n >= 1 ? n : 1; };
