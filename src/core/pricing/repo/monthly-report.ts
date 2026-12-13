import { and, eq, isNull, lt, or } from 'drizzle-orm';
import type { UserContext } from '../../auth/types';
import { getRuntime } from '../../runtime';
import { monthlyReportToken, userPreference } from '../../db/schema/themes';

// Monatsbericht per Mail (Spec Monatsbericht §2.1, §2.2): Schalter, zuletzt erledigter Monat und Abmeldelink nur des eigenen Kontos.
// Die Aufrufer fassen mehrere Schritte in `collectionTransaction` (BEGIN IMMEDIATE).
const database = (ctx: UserContext) => ctx.db ?? getRuntime().db;
export type MonthlyReportSetting = { on: boolean; last: string | null };
const own = (ctx: UserContext) => eq(userPreference.userId, ctx.userId);
const open = (month: string) => and(eq(userPreference.monthlyReportOn, true), or(isNull(userPreference.monthlyReportLast), lt(userPreference.monthlyReportLast, month)));

export function monthlyReportSetting(ctx: UserContext): MonthlyReportSetting {
  return database(ctx).select({ on: userPreference.monthlyReportOn, last: userPreference.monthlyReportLast }).from(userPreference).where(own(ctx)).get() ?? { on: false, last: null };
}
export function writeMonthlyReportSetting(ctx: UserContext, setting: MonthlyReportSetting): void {
  const set = { monthlyReportOn: setting.on, monthlyReportLast: setting.last };
  database(ctx).insert(userPreference).values({ userId: ctx.userId, ...set }).onConflictDoUpdate({ target: userPreference.userId, set }).run();
}
/**
 * Verbucht `month`, wenn der Bericht eingeschaltet und der Monat offen ist, und ersetzt den Abmeldelink (nur der Hash). Liefert den vorigen Marker
 * für `releaseMonthlyReport` oder `false`, wenn nichts zu tun ist.
 */
export function claimMonthlyReport(ctx: UserContext, month: string, tokenHash: string, createdAt: string): { previous: string | null } | false {
  const db = database(ctx);
  const row = db.select({ last: userPreference.monthlyReportLast }).from(userPreference).where(and(own(ctx), open(month))).get();
  if (!row) return false;
  db.update(userPreference).set({ monthlyReportLast: month }).where(own(ctx)).run();
  db.insert(monthlyReportToken).values({ userId: ctx.userId, tokenHash, createdAt })
    .onConflictDoUpdate({ target: monthlyReportToken.userId, set: { tokenHash, createdAt } }).run();
  return { previous: row.last };
}
/** Nimmt die Verbuchung von `month` zurück (Resend lehnte ab); nur, wenn der Marker noch auf diesem Monat steht. Der Link bleibt ersetzt. */
export function releaseMonthlyReport(ctx: UserContext, month: string, previous: string | null): boolean {
  return database(ctx).update(userPreference).set({ monthlyReportLast: previous }).where(and(own(ctx), eq(userPreference.monthlyReportLast, month))).run().changes === 1;
}
/** Monat ohne Mail erledigt (kein Tagesstand): nur vorwärts und nur eingeschaltet. */
export function skipMonthlyReport(ctx: UserContext, month: string): boolean {
  return database(ctx).update(userPreference).set({ monthlyReportLast: month }).where(and(own(ctx), open(month))).run().changes === 1;
}
