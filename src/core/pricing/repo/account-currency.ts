import { eq } from 'drizzle-orm';
import type { UserContext } from '../../auth/types';
import { getRuntime } from '../../runtime';
import { user } from '../../db/schema/auth';
import { accountCurrency } from '../../db/schema/pricing';
/** Gespeicherte Währungen und Land des eigenen Kontos (Spec Preise §7.7); `currencies` `null` ohne eigene Wahl. */
export function accountCurrencyRow(ctx: UserContext): { currencies: string[] | null; country: string | null } {
  const db = ctx.db ?? getRuntime().db;
  const row = db.select({ country: user.country, currencies: accountCurrency.currencies }).from(user)
    .leftJoin(accountCurrency, eq(accountCurrency.userId, user.id)).where(eq(user.id, ctx.userId)).get();
  return { currencies: row?.currencies ?? null, country: row?.country ?? null };
}
/** Wahl des eigenen Kontos speichern (geprüft vom Aufrufer). */
export function storeAccountCurrency(ctx: UserContext, currencies: string[]): void {
  const db = ctx.db ?? getRuntime().db;
  db.insert(accountCurrency).values({ userId: ctx.userId, currencies }).onConflictDoUpdate({ target: accountCurrency.userId, set: { currencies } }).run();
}
