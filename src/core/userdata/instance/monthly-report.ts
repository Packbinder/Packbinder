import { and, asc, eq, isNull, lt, or } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { user } from '../../db/schema/auth';
import { userPreference } from '../../db/schema/themes';

// Monatsbericht (Spec Monatsbericht §2): die zwei Wege über Konten hinweg. Der Job liest nur Empfänger eines fälligen Monats; der Abmeldelink
// ändert ohne Sitzung genau den Schalter des Kontos, dem der Token gehört.

/** Konten mit eingeschaltetem Bericht, bestätigter Adresse und offenem `month`, nach ID. */
export function monthlyReportRecipients(tx: Db, month: string): { userId: string; role: 'admin' | 'user'; email: string; locale: 'de' | 'en' }[] {
  return tx.select({ userId: user.id, role: user.role, email: user.email, locale: user.locale }).from(userPreference).innerJoin(user, eq(user.id, userPreference.userId))
    .where(and(eq(userPreference.monthlyReportOn, true), eq(user.emailVerified, true), or(isNull(userPreference.monthlyReportLast), lt(userPreference.monthlyReportLast, month))))
    .orderBy(asc(user.id)).all()
    .map(row => ({ userId: row.userId, role: row.role === 'admin' ? 'admin' : 'user', email: row.email, locale: row.locale === 'en' ? 'en' : 'de' }));
}

/** Löst einen Abmeldelink atomar ein (BEGIN IMMEDIATE): Token weg, Schalter aus; sonst nichts. `false`, wenn es den Hash nicht (mehr) gibt. */
export function redeemMonthlyReportToken(tx: Db, tokenHash: string): boolean {
  return tx.$client.transaction(() => {
    const row = tx.$client.prepare('DELETE FROM monthly_report_token WHERE token_hash = ? RETURNING user_id').get(tokenHash) as { user_id: string } | undefined;
    if (!row) return false;
    tx.$client.prepare('UPDATE user_preference SET monthly_report_on = 0 WHERE user_id = ?').run(row.user_id);
    return true;
  }).immediate();
}
