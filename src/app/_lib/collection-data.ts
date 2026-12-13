import type { CurrencySeries } from '@/components/app/collection-chart';
import type { UserContext } from '@/core/auth/types';
import { listEnabledGames } from '@/core/catalog/read';
import { gameModules } from '@/core/modules/games';
import { calendarDay } from '@/core/pricing/import';
import { snapshotSeries } from '@/core/pricing/snapshot';
import { getRuntime } from '@/core/runtime';
import type { Locale } from '@/i18n/routing';
import { chartPoints, priceSourceNotes, type PriceSourceNote } from './collection-view';

// Lesen für die Bestand-Seiten (Plan M5, B2): nur über Kern-Funktionen mit dem UserContext der Sitzung.

export const pick = (names: { de: string; en: string }, locale: Locale) => names[locale];
export const pickName = (name: { en: string; de: string | null }, locale: Locale) => (locale === 'de' ? name.de ?? name.en : name.en);

/** Heutiger Kalendertag in der Zeitzone der Instanz. */
export function today(): string {
  return calendarDay(new Date(), getRuntime().config.timezone);
}

/** Bekanntes Spiel-Modul oder null (Spiel-Ansicht); eingeschaltet oder nicht. */
export function gameOf(id: string) {
  return gameModules().find(g => g.manifest.id === id)?.manifest ?? null;
}

/** Eingeschaltete Spiele, für Karten nur solche mit Einzelkarten. */
export function filterGames(locale: Locale, kind?: 'card' | 'sealed') {
  return listEnabledGames().filter(g => kind !== 'card' || g.kind === 'full').map(g => ({ id: g.id, name: pick(g.names, locale), kind: g.kind }));
}

const DAYS = 365;

/**
 * Tagesstände der letzten 365 Tage für Karten, Sealed und beide, je Währung eine Reihe (Plan Preise T4.7a, nie addiert); Lücken
 * bleiben Lücken. Die Fußzeile nennt die Quellen, die in diesen Ständen Marktwerte tragen, nicht die heutiger Preise (Spec Preise §7.7b).
 */
export async function chartSeries(ctx: UserContext, gameId?: string, currencies: readonly string[] = ['EUR']): Promise<{ series: CurrencySeries[]; end: string; empty: boolean; notes: PriceSourceNote[]; importedUntil: string | null }> {
  const end = today();
  const from = new Date(Date.parse(`${end}T00:00:00Z`) - (DAYS - 1) * 86_400_000).toISOString().slice(0, 10);
  const days = await snapshotSeries(ctx, { from, to: end, gameId });
  const [cards, sealed] = [await snapshotSeries(ctx, { from, to: end, gameId, kind: 'card' }), await snapshotSeries(ctx, { from, to: end, gameId, kind: 'sealed' })];
  const series = currencies.map(currency => ({ currency, points: { both: chartPoints(days, currency), cards: chartPoints(cards, currency), sealed: chartPoints(sealed, currency) } }))
    .filter(s => s.points.both.length > 0);
  const shown = new Set(series.map(s => s.currency));
  const notes = priceSourceNotes(days.flatMap(d => currencies.filter(c => shown.has(c)).flatMap(c => {
    const part = c === 'EUR' ? d : d.currencies[c];
    return part ? Object.keys(part.market).map(source => ({ source, currency: c, priceDay: part.priceDay })) : [];
  })));
  // Letzter Tag mit übernommenem Wertverlauf (Spec Karten §3) für die Fußzeile; der Quellenname steht nie am Wert.
  const importedUntil = shown.has('EUR') ? days.filter(d => d.imported).at(-1)?.day ?? null : null;
  return { series, end, empty: series.length === 0, notes, importedUntil };
}
