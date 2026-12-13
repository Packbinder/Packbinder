import { and, eq } from 'drizzle-orm';
import type { UserContext } from '../../auth/types';
import { getRuntime } from '../../runtime';
import { catalogItem } from '../../db/schema/catalog';
import { collectionEntry } from '../../db/schema/collection';
import { accountValueRule } from '../../db/schema/pricing';
import { userPreference } from '../../db/schema/themes';

// Abschlag je Zustand und Sprache (Spec Abschlag §3): nur eigene Regeln, nie instanzweit.
const database = (ctx: UserContext) => ctx.db ?? getRuntime().db;
export type ValueRule = { kind: 'condition' | 'language'; key: string; percent: number };
export type ValueRuleState = { on: boolean; rules: ValueRule[] };

export function valueRuleState(ctx: UserContext): ValueRuleState {
  const db = database(ctx);
  const on = db.select({ on: userPreference.valueRulesOn }).from(userPreference).where(eq(userPreference.userId, ctx.userId)).get()?.on ?? false;
  return { on, rules: db.select({ kind: accountValueRule.kind, key: accountValueRule.key, percent: accountValueRule.percent }).from(accountValueRule).where(eq(accountValueRule.userId, ctx.userId)).all() };
}
/** Setzt Schalter und nennt Regeln neu; Regeln ohne Nennung bleiben (eine Sprache, die gerade nicht im Bestand ist). */
export function writeValueRules(ctx: UserContext, on: boolean, rules: ValueRule[]): void {
  const db = database(ctx);
  db.insert(userPreference).values({ userId: ctx.userId, valueRulesOn: on }).onConflictDoUpdate({ target: userPreference.userId, set: { valueRulesOn: on } }).run();
  for (const rule of rules) db.insert(accountValueRule).values({ userId: ctx.userId, ...rule })
    .onConflictDoUpdate({ target: [accountValueRule.userId, accountValueRule.kind, accountValueRule.key], set: { percent: rule.percent } }).run();
}
/** Wiederherstellen: ersetzt alle Regeln des Kontos. */
export function replaceValueRules(ctx: UserContext, on: boolean, rules: ValueRule[]): void {
  database(ctx).delete(accountValueRule).where(eq(accountValueRule.userId, ctx.userId)).run();
  writeValueRules(ctx, on, rules);
}
/** Sprachen aktiver Karten-Posten aus dem Katalog; nur dort wirkt der Abschlag. */
export function activeCardLanguages(ctx: UserContext): string[] {
  return database(ctx).selectDistinct({ language: collectionEntry.language }).from(collectionEntry).innerJoin(catalogItem, and(eq(catalogItem.id, collectionEntry.itemId), eq(catalogItem.kind, 'card')))
    .where(and(eq(collectionEntry.userId, ctx.userId), eq(collectionEntry.status, 'active'))).orderBy(collectionEntry.language).all().map(row => row.language);
}
