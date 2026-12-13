import type { Db } from '../db/client';
import { getRuntime } from '../runtime';
import { fail } from '../collection/rules';
import { COUNTRIES } from './countries';
import { apiError } from './errors';
import { setAccountCurrenciesSync } from '../pricing/currency';
import type { UserContext } from './types';

export type AccountProfile = { country: string; language: 'de' | 'en' };

/** Land und Sprache des eigenen Kontos (Zusatzfelder aus M2). */
export async function accountProfile(ctx: UserContext): Promise<AccountProfile> {
  const row = getRuntime().db.$client.prepare('SELECT country, coalesce(locale, \'de\') AS locale FROM user WHERE id = ?').get(ctx.userId) as { country: string; locale: string } | undefined;
  if (!row) throw apiError('USER_NOT_FOUND');
  return { country: row.country, language: row.locale === 'en' ? 'en' : 'de' };
}

/** Eigene Server-Funktion statt `update-user` (Plan M5, C1): nur Land, Sprache und Währungen, nur das eigene Konto. */
export async function updateAccountProfile(ctx: UserContext, input: { country: string; language: string; currencies?: string[] }): Promise<void> {
  const { db } = getRuntime();
  db.$client.transaction(() => {
    updateAccountProfileSync(db, ctx, input);
    // Nach dem Land: dieselbe Transaktion, nur angebotene Währungen (`INVALID_CURRENCY`).
    if (input.currencies !== undefined) setAccountCurrenciesSync({ ...ctx, db }, input.currencies);
  }).immediate();
}
/** Dasselbe innerhalb einer laufenden synchronen Transaktion (Ersteinrichtung, `completeSetup`). */
export function updateAccountProfileSync(db: Db, ctx: UserContext, input: { country: string; language: string }): void {
  if (!COUNTRIES.includes(input.country)) fail('INVALID_COUNTRY');
  if (input.language !== 'de' && input.language !== 'en') fail('INVALID_LANGUAGE');
  const changed = db.$client.prepare('UPDATE user SET country = ?, locale = ?, updated_at = ? WHERE id = ?')
    .run(input.country, input.language, Date.now(), ctx.userId).changes;
  if (changed === 0) throw apiError('USER_NOT_FOUND');
}
