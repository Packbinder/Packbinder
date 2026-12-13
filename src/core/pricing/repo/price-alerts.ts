import { eq } from 'drizzle-orm';
import type { UserContext } from '../../auth/types';
import { getRuntime } from '../../runtime';
import { userPreference } from '../../db/schema/themes';

// Preis-Hinweise (Spec Preis-Hinweise §1): nur die eigene Einstellung, Standard aus den Spalten-Vorbelegungen.
const database = (ctx: UserContext) => ctx.db ?? getRuntime().db;
export type PriceAlertSettings = { on: boolean; percent: number; minMinor: number };
export const PRICE_ALERT_DEFAULTS: PriceAlertSettings = { on: false, percent: 20, minMinor: 100 };

export function priceAlertSettings(ctx: UserContext): PriceAlertSettings {
  return database(ctx).select({ on: userPreference.priceAlertsOn, percent: userPreference.priceAlertPercent, minMinor: userPreference.priceAlertMinMinor }).from(userPreference).where(eq(userPreference.userId, ctx.userId)).get() ?? { ...PRICE_ALERT_DEFAULTS };
}
export function writePriceAlertSettings(ctx: UserContext, settings: PriceAlertSettings): void {
  const set = { priceAlertsOn: settings.on, priceAlertPercent: settings.percent, priceAlertMinMinor: settings.minMinor };
  database(ctx).insert(userPreference).values({ userId: ctx.userId, ...set }).onConflictDoUpdate({ target: userPreference.userId, set }).run();
}
