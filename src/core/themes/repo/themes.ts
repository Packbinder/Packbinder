import { and, eq } from 'drizzle-orm';
import { ulid } from 'ulidx';
import type { UserContext } from '../../auth/types';
import { getRuntime } from '../../runtime';
import { userPreference, userTheme } from '../../db/schema/themes';

// Eigene Themes und Aussehen-Wahl eines Kontos (Plan M5d). `data` ist immer bereits geprüft (parseTheme), dieser Ort
// schreibt nur.
export type OwnThemeRow = typeof userTheme.$inferSelect;
export type PreferenceRow = { themeId: string | null; mode: 'light' | 'dark' | 'system' };
const database = (ctx: UserContext) => ctx.db ?? getRuntime().db;
const mine = (ctx: UserContext, id: string) => and(eq(userTheme.userId, ctx.userId), eq(userTheme.id, id));

export function listOwnThemes(ctx: UserContext): OwnThemeRow[] {
  return database(ctx).select().from(userTheme).where(eq(userTheme.userId, ctx.userId)).orderBy(userTheme.createdAt, userTheme.id).all();
}
export function ownTheme(ctx: UserContext, id: string): OwnThemeRow | undefined {
  return database(ctx).select().from(userTheme).where(mine(ctx, id)).get();
}
export function countOwnThemes(ctx: UserContext): number {
  return database(ctx).select({ id: userTheme.id }).from(userTheme).where(eq(userTheme.userId, ctx.userId)).all().length;
}
export function insertOwnTheme(ctx: UserContext, input: { kind: 'file' | 'custom'; data: string; createdAt?: string; updatedAt?: string }): OwnThemeRow {
  const now = new Date().toISOString();
  return database(ctx).insert(userTheme).values({ id: ulid(), userId: ctx.userId, kind: input.kind, data: input.data, createdAt: input.createdAt ?? now, updatedAt: input.updatedAt ?? input.createdAt ?? now }).returning().get();
}
export function replaceOwnTheme(ctx: UserContext, id: string, data: string): OwnThemeRow | undefined {
  return database(ctx).update(userTheme).set({ data, updatedAt: new Date().toISOString() }).where(mine(ctx, id)).returning().get();
}
/** „Eigene Farben“: genau ein Theme je Konto, angelegt oder geändert. */
export function upsertCustomTheme(ctx: UserContext, data: string): OwnThemeRow {
  const existing = database(ctx).select().from(userTheme).where(and(eq(userTheme.userId, ctx.userId), eq(userTheme.kind, 'custom'))).get();
  return existing ? replaceOwnTheme(ctx, existing.id, data)! : insertOwnTheme(ctx, { kind: 'custom', data });
}
export function customThemeRow(ctx: UserContext): OwnThemeRow | undefined {
  return database(ctx).select().from(userTheme).where(and(eq(userTheme.userId, ctx.userId), eq(userTheme.kind, 'custom'))).get();
}
/** Löscht ein eigenes Theme; war es gewählt, gilt danach wieder der Standard. */
export function deleteOwnTheme(ctx: UserContext, id: string): boolean {
  const db = database(ctx);
  const removed = db.delete(userTheme).where(mine(ctx, id)).returning({ id: userTheme.id }).all().length > 0;
  if (removed) db.update(userPreference).set({ themeId: null }).where(and(eq(userPreference.userId, ctx.userId), eq(userPreference.themeId, id))).run();
  return removed;
}
export function preference(ctx: UserContext): PreferenceRow | null {
  const row = database(ctx).select({ themeId: userPreference.themeId, mode: userPreference.mode }).from(userPreference).where(eq(userPreference.userId, ctx.userId)).get();
  return row ?? null;
}
export function setPreferenceRow(ctx: UserContext, value: PreferenceRow): void {
  database(ctx).insert(userPreference).values({ userId: ctx.userId, ...value }).onConflictDoUpdate({ target: userPreference.userId, set: value }).run();
}
