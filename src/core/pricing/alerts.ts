import type { UserContext } from '../auth/types';
import { fail, collectionConfig } from '../collection/rules';
import { collectionRead, collectionTransaction } from '../collection/transaction';
import { reachedWishTargetsSync, type ReachedWish } from '../collection/wishlist';
import type { PriceAlertsSection } from '../exchange/format';
import { accountCurrenciesSync } from './currency';
import { calendarDays } from './day';
import { moverEntries } from './repo/values';
import { priceAlertSettings, PRICE_ALERT_DEFAULTS, writePriceAlertSettings, type PriceAlertSettings } from './repo/price-alerts';
import { marketCompareSync } from './value';

// Preis-Hinweise am Bestand (Spec Preis-Hinweise §1): gerechnet beim Aufruf, nichts wird gespeichert, kein Job. Die App bewertet, sie empfiehlt nicht.
export { PRICE_ALERT_DEFAULTS, type PriceAlertSettings };
export const PRICE_ALERT_DAYS = 7;
const PERCENT_MIN = 5; const PERCENT_MAX = 500; const MIN_MINOR_MAX = 10_000_000;

export async function getPriceAlertSettings(ctx: UserContext): Promise<PriceAlertSettings> { return priceAlertSettings(ctx); }
export async function savePriceAlertSettings(ctx: UserContext, input: PriceAlertSettings): Promise<void> {
  if (!Number.isInteger(input?.percent) || input.percent < PERCENT_MIN || input.percent > PERCENT_MAX) fail('INVALID_ALERT_PERCENT');
  if (!Number.isInteger(input.minMinor) || input.minMinor < 1 || input.minMinor > MIN_MINOR_MAX) fail('INVALID_ALERT_MIN');
  collectionTransaction(ctx, scoped => writePriceAlertSettings(scoped, { on: input.on === true, percent: input.percent, minMinor: input.minMinor }));
}
export function exportPriceAlerts(ctx: UserContext): PriceAlertsSection { return priceAlertSettings(ctx); }
/** Abschnitt `priceAlerts` beim Wiederherstellen; ältere Exporte haben keinen, dann bleibt die Einstellung des Kontos. Die Grenzen prüft das Schema. */
export function restorePriceAlerts(ctx: UserContext, section: PriceAlertsSection | undefined): void {
  if (section) writePriceAlertSettings(ctx, section);
}

export type PriceAlert = Omit<ReturnType<typeof moverEntries>[number], 'ownedSince'> & { fromMinor: number; toMinor: number; /** Bewegung je Stück. */ changeMinor: number; percent: number; source: string };
export type PriceAlertsView = { on: boolean; settings: PriceAlertSettings; from: string; to: string; byCurrency: Record<string, { up: PriceAlert[]; down: PriceAlert[] }>; /** Erreichte Zielpreise der Wunschliste (Spec Preis-Hinweise §2). */ targets: ReachedWish[]; count: number; sources: { source: string; currency: string; priceDay: string | null }[] };

const daysBefore = (day: string, days: number) => { const date = new Date(`${day}T00:00:00Z`); date.setUTCDate(date.getUTCDate() - days); return date.toISOString().slice(0, 10); };

/**
 * Bewegungen der letzten 7 Tage je Kontowährung: eigene aktive Posten, die am Anfangstag schon im Besitz waren, über denselben Vergleich wie der Rückblick (dieselbe Quelle,
 * zugelassene Werte, Abschlag, Altersregel). Prozent- und Mindestgrenze müssen beide erreicht sein, je Stück. Ein Anfangswert von 0 hat keine Prozentbasis.
 * Dazu die erreichten Zielpreise der Wunschliste als eigener Block. Ist der Schalter aus, wird nichts gerechnet.
 */
export async function priceAlerts(ctx: UserContext, opts: { today: string; timezone?: string }): Promise<PriceAlertsView> {
  const from = daysBefore(opts.today, PRICE_ALERT_DAYS); const to = opts.today;
  const settings = priceAlertSettings(ctx);
  if (!settings.on) return { on: false, settings, from, to, byCurrency: {}, targets: [], count: 0, sources: [] };
  const timezone = opts.timezone ?? collectionConfig().timezone;
  return collectionRead(ctx, scoped => {
    const dayOf = calendarDays(timezone);
    const rows = moverEntries(scoped).filter(row => dayOf(new Date(row.ownedSince)) <= from);
    const view: PriceAlertsView = { on: true, settings, from, to, byCurrency: {}, targets: [], count: 0, sources: [] };
    for (const currency of accountCurrenciesSync(scoped)) {
      const compared = marketCompareSync(scoped, { from, to, currency, rows });
      const alerts = rows.flatMap((row, n): PriceAlert[] => {
        const compare = compared[n]; if (!compare || compare.fromMinor === 0) return [];
        const changeMinor = compare.toMinor - compare.fromMinor; const amount = Math.abs(changeMinor);
        // In ganzen Zahlen verglichen: genau an der Grenze zählt, ohne Rundung über Kommazahlen.
        if (amount < settings.minMinor || amount * 100 < settings.percent * compare.fromMinor) return [];
        const { ownedSince: _since, ...rest } = row; void _since;
        return [{ ...rest, fromMinor: compare.fromMinor, toMinor: compare.toMinor, changeMinor, percent: changeMinor / compare.fromMinor * 100, source: compare.source }];
      });
      const order = (a: PriceAlert, b: PriceAlert) => Math.abs(b.changeMinor) - Math.abs(a.changeMinor) || a.entryId.localeCompare(b.entryId);
      view.byCurrency[currency] = { up: alerts.filter(a => a.changeMinor > 0).sort(order), down: alerts.filter(a => a.changeMinor < 0).sort(order) };
      view.count += alerts.length;
      for (const source of new Set(alerts.map(a => a.source))) view.sources.push({ source, currency, priceDay: compared.find(c => c?.source === source)?.priceDay ?? null });
    }
    view.targets = reachedWishTargetsSync(scoped, { day: to, timezone });
    view.count += view.targets.length;
    for (const { source, currency, priceDay } of view.targets) {
      const known = view.sources.find(s => s.source === source && s.currency === currency);
      if (!known) view.sources.push({ source, currency, priceDay });
      else if (priceDay && (!known.priceDay || priceDay > known.priceDay)) known.priceDay = priceDay;
    }
    return view;
  });
}
