import { eq } from 'drizzle-orm';
import type { UserContext } from '../auth/types';
import { fail } from '../collection/rules';
import type { Db } from '../db/client';
import { catalogGame } from '../db/schema/catalog';
import { gameModules } from '../modules/games';
import { sourceModules } from '../modules/sources';
import { getRuntime } from '../runtime';
import { sourceEnabled } from '../settings';
import { accountCurrencyRow, storeAccountCurrency } from './repo/account-currency';

// Währungen (Spec Preise §7.4, §7.7, §7.7a): EUR ist die Grundwährung (Kaufpreise, Summen wie bisher); jede Preisquelle liefert genau
// eine Währung (Vertrag `currency`). Umgerechnet wird nie.
export const BASE_CURRENCY = 'EUR';
/** Alle Währungen, die ein Kaufpreis haben darf: EUR und die Währungen der registrierten Preisquellen (unabhängig vom Schalter). */
export function knownCurrencies(): string[] {
  return [...new Set([BASE_CURRENCY, ...sourceModules().filter(s => s.priceGuide && s.currency).map(s => s.currency!)])];
}
/**
 * Währungen mit Marktpreisen auf der Instanz (Konto- und Verwaltungswahl): EUR immer; eine weitere nur, wenn eine eingeschaltete
 * Quelle dieser Währung für mindestens ein eingeschaltetes Spiel Preise liefert (Spec §7.7b).
 */
export function availableCurrencies(db: Db, opts: { anyGame?: boolean } = {}): string[] {
  const enabled = new Set(db.select({ id: catalogGame.id }).from(catalogGame).where(eq(catalogGame.enabled, true)).all().map(g => g.id));
  const out = new Set([BASE_CURRENCY]);
  for (const game of gameModules()) {
    // `anyGame`: Ersteinrichtung, Schritt 1 kommt vor der Spielewahl; geprüft wird beim Abschluss gegen die gewählten Spiele.
    if (!opts.anyGame && !enabled.has(game.manifest.id)) continue;
    for (const id of Object.keys(game.manifest.sources)) {
      const source = sourceModules().find(s => s.id === id);
      if (source?.priceGuide && source.currency && sourceEnabled(db, source.id, source)) out.add(source.currency);
    }
  }
  return knownCurrencies().filter(c => out.has(c));
}
/** Wahlmöglichkeiten für „Sprache und Währung“: jede Währung allein, dazu EUR mit jeder weiteren („EUR und USD“). */
export function currencyChoices(db: Db, opts: { anyGame?: boolean } = {}): string[][] {
  const available = availableCurrencies(db, opts);
  return [...available.map(c => [c]), ...available.filter(c => c !== BASE_CURRENCY).map(c => [BASE_CURRENCY, c])];
}
/** Vorbelegung nach Land (Entscheid Orchestrator, Spec §7.7): USA → USD, sonst EUR; nur angebotene Währungen. */
export function defaultCurrencies(db: Db, country: string | null): string[] {
  return country === 'US' && availableCurrencies(db).includes('USD') ? ['USD'] : [BASE_CURRENCY];
}
function valid(value: unknown, available: readonly string[]): value is string[] {
  return Array.isArray(value) && value.length >= 1 && value.length <= 4 && value.every(c => typeof c === 'string' && available.includes(c)) && new Set(value).size === value.length;
}
/**
 * Währungen des Kontos in Reihenfolge (die erste ist die Hauptwährung neuer Posten). Eine gespeicherte Wahl gilt nur mit angebotenen
 * Währungen; sonst die Vorbelegung nach Land. Die Wahl bleibt gespeichert, wenn eine Währung zeitweise nicht angeboten wird.
 */
export function accountCurrenciesSync(ctx: UserContext): string[] {
  const db = ctx.db ?? getRuntime().db; const row = accountCurrencyRow({ ...ctx, db });
  const available = availableCurrencies(db); const shown = (row.currencies ?? []).filter(c => available.includes(c));
  return shown.length ? shown : defaultCurrencies(db, row.country);
}
export async function accountCurrencies(ctx: UserContext): Promise<string[]> { return accountCurrenciesSync(ctx); }
/** Hauptwährung neuer Posten: erste Währung des Kontos (Standard EUR). */
export function mainCurrency(ctx: UserContext): string { return accountCurrenciesSync(ctx)[0] ?? BASE_CURRENCY; }
/** Wahl speichern, nur angebotene Währungen (`INVALID_CURRENCY`); innerhalb einer laufenden Transaktion (Ersteinrichtung) synchron. */
export function setAccountCurrenciesSync(ctx: UserContext, currencies: unknown): void {
  const db = ctx.db ?? getRuntime().db;
  if (!valid(currencies, availableCurrencies(db))) fail('INVALID_CURRENCY');
  storeAccountCurrency({ ...ctx, db }, currencies);
}
export type CurrencyAdminRow = { currency: string; sources: { id: string; name: string; enabled: boolean; defaultEnabled: boolean }[]; games: string[] };
/**
 * Verwaltung „Währungen“ (Spec Preise §7.7a, §7.7b): je Währung ihre Preisquellen mit Schalter und die eingeschalteten Spiele, für die sie
 * Preise liefert; nur Währungen mit mindestens einem solchen Spiel. Der Schalter bleibt der Quellen-Schalter (`setSourceEnabled`); fällt eine
 * Währung weg (Spiel aus), bleibt ihre Einstellung.
 */
export function currencyAdminRows(db: Db): CurrencyAdminRow[] {
  const enabled = new Set(db.select({ id: catalogGame.id }).from(catalogGame).where(eq(catalogGame.enabled, true)).all().map(g => g.id));
  const games = gameModules().filter(g => enabled.has(g.manifest.id));
  return knownCurrencies().flatMap(currency => {
    const sources = sourceModules().filter(s => s.priceGuide && (s.currency ?? BASE_CURRENCY) === currency);
    const using = games.filter(g => sources.some(s => s.id in g.manifest.sources)).map(g => g.manifest.id);
    return using.length ? [{ currency, games: using,
      sources: sources.map(s => ({ id: s.id, name: s.name ?? s.id, enabled: sourceEnabled(db, s.id, s), defaultEnabled: s.defaultEnabled !== false })) }] : [];
  });
}
