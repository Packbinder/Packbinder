import { eq } from 'drizzle-orm';
import type { UserContext } from '../auth/types';
import { assertAdmin } from '../auth/admin';
import type { Db } from '../db/client';
import { instanceMeta } from '../db/schema/meta';
import { runInTransaction } from '../db/tx';
import { fail } from '../collection/rules';
import { getRuntime } from '../runtime';
import type { ThemesSection } from '../exchange/format';
import { THEME_FILE_MAX_BYTES, THEMES_PER_ACCOUNT, contrastFailures, customColorsTheme, parseTheme, parseThemeFile, themeCss, type ContrastFailure, type CustomColorsInput, type Theme, type ThemeParse } from './format';
export type { CustomColorsInput } from './format';
import { shippedThemes } from './shipped';
import * as repo from './repo/themes';

// Verwaltung der Themes (Plan M5d, Spec §4.3). Jeder Weg zu `themeCss` läuft vorher durch `parseTheme`: Hochladen,
// „Eigene Farben“, Wiederherstellen und das Lesen gespeicherter Themes.

/** `data-theme` des gewählten eigenen Themes; ein mitgeliefertes Theme darf diese ID nicht tragen (shipped.ts). */
export const OWN_THEME_ATTR = 'own';
export const VIEW_MODES = ['light', 'dark', 'system'] as const;
export type ViewMode = typeof VIEW_MODES[number];
export type ThemeSettings = { enabled: string[]; defaultId: string; allowCustom: boolean };
export type OwnThemeView = { id: string; kind: 'file' | 'custom'; theme: Theme; warnings: ContrastFailure[]; createdAt: string; updatedAt: string };
export type Appearance = { themeId: string; mode: ViewMode; css: string };

const database = (ctx: UserContext | null, db?: Db) => ctx?.db ?? db ?? getRuntime().db;
const metaValue = (db: Db, key: string) => db.select().from(instanceMeta).where(eq(instanceMeta.key, key)).get()?.value;
const setMeta = (db: Db, key: string, value: string) => db.insert(instanceMeta).values({ key, value }).onConflictDoUpdate({ target: instanceMeta.key, set: { value } }).run();

export function themeSettings(db: Db = getRuntime().db): ThemeSettings {
  const ids = shippedThemes().map(t => t.id);
  const enabled = ids.filter(id => metaValue(db, `theme:${id}:enabled`) !== 'false');
  const chosen = metaValue(db, 'themes:default');
  // Der Standard ist immer eingeschaltet; ohne gültige Wahl gilt das erste eingeschaltete (sonst das erste) Theme.
  const defaultId = chosen && enabled.includes(chosen) ? chosen : enabled[0] ?? ids[0];
  return { enabled: enabled.length ? enabled : [defaultId], defaultId, allowCustom: metaValue(db, 'themes:custom') !== 'false' };
}
export function defaultTheme(db: Db = getRuntime().db): Theme {
  const id = themeSettings(db).defaultId;
  return shippedThemes().find(t => t.id === id)!;
}

export async function setThemeEnabled(admin: UserContext, id: string, enabled: boolean): Promise<void> {
  runInTransaction(database(admin), tx => {
    assertAdmin(tx, admin);
    if (!shippedThemes().some(t => t.id === id) || typeof enabled !== 'boolean') fail('NOT_FOUND');
    if (!enabled && themeSettings(tx).defaultId === id) fail('THEME_DEFAULT_REQUIRED');
    setMeta(tx, `theme:${id}:enabled`, String(enabled));
  });
}
export async function setDefaultTheme(admin: UserContext, id: string): Promise<void> {
  runInTransaction(database(admin), tx => {
    assertAdmin(tx, admin);
    if (!themeSettings(tx).enabled.includes(id)) fail('NOT_FOUND');
    setMeta(tx, 'themes:default', id);
  });
}
export async function setCustomThemesAllowed(admin: UserContext, allowed: boolean): Promise<void> {
  runInTransaction(database(admin), tx => {
    assertAdmin(tx, admin);
    if (typeof allowed !== 'boolean') fail('NOT_FOUND');
    setMeta(tx, 'themes:custom', String(allowed));
  });
}

/** Gespeicherte Themes laufen bei jedem Lesen erneut durch die Prüfung; was nicht mehr besteht, gilt als nicht vorhanden. */
function ownView(row: repo.OwnThemeRow, fallback: Theme): OwnThemeView | null {
  let raw: unknown;
  try { raw = JSON.parse(row.data); } catch { return null; }
  const parsed = parseTheme(raw, { fallback });
  return parsed.ok ? { id: row.id, kind: row.kind, theme: parsed.theme, warnings: contrastFailures(parsed.theme), createdAt: row.createdAt, updatedAt: row.updatedAt } : null;
}
const accepted = (parsed: ThemeParse): Theme => parsed.ok ? parsed.theme : fail(parsed.code);
const userTx = <T>(ctx: UserContext, fn: (scoped: UserContext) => T extends PromiseLike<unknown> ? never : T): T => runInTransaction(database(ctx), tx => fn({ ...ctx, db: tx }));
function assertRoom(scoped: UserContext, extra: number) {
  if (repo.countOwnThemes(scoped) + extra > THEMES_PER_ACCOUNT) fail('THEME_LIMIT');
}

export async function listThemes(ctx: UserContext) {
  const db = database(ctx); const settings = themeSettings(db); const fallback = defaultTheme(db);
  return {
    settings,
    shipped: shippedThemes().map(theme => ({ id: theme.id, theme, enabled: settings.enabled.includes(theme.id) })),
    own: repo.listOwnThemes(ctx).flatMap(row => ownView(row, fallback) ?? []),
    preference: repo.preference(ctx) ?? { themeId: null, mode: 'system' as ViewMode },
  };
}

/** Theme-Datei hochladen: Größe vor dem Parsen, Prüfung mit dem Standard-Theme als Rückfall, dann speichern. */
export async function uploadTheme(ctx: UserContext, bytes: Uint8Array): Promise<{ id: string; warnings: ContrastFailure[] }> {
  return userTx(ctx, scoped => {
    if (!themeSettings(scoped.db!).allowCustom) fail('THEMES_LOCKED');
    const theme = accepted(parseThemeFile(bytes, { fallback: defaultTheme(scoped.db!) }));
    assertRoom(scoped, 1);
    return { id: repo.insertOwnTheme(scoped, { kind: 'file', data: JSON.stringify(theme) }).id, warnings: contrastFailures(theme) };
  });
}

export async function saveCustomColors(ctx: UserContext, input: CustomColorsInput): Promise<{ id: string; warnings: ContrastFailure[] }> {
  return userTx(ctx, scoped => {
    const settings = themeSettings(scoped.db!);
    if (!settings.allowCustom) fail('THEMES_LOCKED');
    const base = shippedThemes().find(t => t.id === input?.base && settings.enabled.includes(t.id)) ?? fail('NOT_FOUND');
    const theme = accepted(customColorsTheme(input, base));
    if (!repo.customThemeRow(scoped)) assertRoom(scoped, 1);
    return { id: repo.upsertCustomTheme(scoped, JSON.stringify(theme)).id, warnings: contrastFailures(theme) };
  });
}

export async function deleteTheme(ctx: UserContext, id: string): Promise<void> {
  userTx(ctx, scoped => { if (typeof id !== 'string' || !repo.deleteOwnTheme(scoped, id)) fail('NOT_FOUND'); });
}

/** Wahl von Theme (`null` = Standard der Instanz) und Modus. Gewählt werden nur eingeschaltete oder eigene Themes. */
export async function setAppearance(ctx: UserContext, input: { themeId: string | null; mode: ViewMode }): Promise<void> {
  userTx(ctx, scoped => {
    if (!VIEW_MODES.includes(input?.mode)) fail('THEME_INVALID');
    const themeId = input.themeId ?? null;
    if (themeId !== null) {
      const settings = themeSettings(scoped.db!);
      if (typeof themeId !== 'string') fail('NOT_FOUND');
      if (!settings.enabled.includes(themeId)) {
        if (!repo.ownTheme(scoped, themeId)) fail('NOT_FOUND');
        if (!settings.allowCustom) fail('THEMES_LOCKED');
      }
    }
    repo.setPreferenceRow(scoped, { themeId, mode: input.mode });
  });
}

/** Aussehen für eine Seite. Ohne Konto, mit ausgeschaltetem oder gesperrtem Theme gilt der Standard (Spec §4.3, Rückfall). */
export function appearance(ctx: UserContext | null, db?: Db): Appearance {
  const conn = database(ctx, db); const settings = themeSettings(conn);
  const fallback: Appearance = { themeId: settings.defaultId, mode: 'system', css: '' };
  if (!ctx) return fallback;
  const pref = repo.preference({ ...ctx, db: conn });
  if (!pref) return fallback;
  const mode = VIEW_MODES.includes(pref.mode) ? pref.mode : 'system';
  if (pref.themeId && settings.enabled.includes(pref.themeId)) return { themeId: pref.themeId, mode, css: '' };
  if (pref.themeId && settings.allowCustom) {
    const row = repo.ownTheme({ ...ctx, db: conn }, pref.themeId);
    const view = row && ownView(row, defaultTheme(conn));
    if (view) return { themeId: OWN_THEME_ATTR, mode, css: themeCss({ ...view.theme, id: OWN_THEME_ATTR }) };
  }
  return { ...fallback, mode };
}

/** Eigene Theme-Datei herunterladen: nur Themes dieses Kontos, als geprüftes JSON. */
export function ownThemeFile(ctx: UserContext, id: string): { name: string; body: string } {
  const db = database(ctx);
  const row = typeof id === 'string' ? repo.ownTheme(ctx, id) : undefined;
  const view = row && ownView(row, defaultTheme(db));
  if (!view) fail('NOT_FOUND');
  return { name: `${view.theme.id}.json`, body: `${JSON.stringify(view.theme, null, 2)}\n` };
}

/** Abschnitt `themes` im Export: gespeicherte Themes (geprüft) und die Wahl. Nur innerhalb der Export-Transaktion. */
export function exportThemes(scoped: UserContext): ThemesSection {
  const fallback = defaultTheme(scoped.db!);
  const items = repo.listOwnThemes(scoped).flatMap(row => {
    const view = ownView(row, fallback);
    return view ? [{ id: row.id, kind: row.kind, theme: view.theme as unknown, createdAt: row.createdAt, updatedAt: row.updatedAt }] : [];
  });
  const pref = repo.preference(scoped);
  return { items, preference: pref && { themeId: pref.themeId && (items.some(t => t.id === pref.themeId) || shippedThemes().some(t => t.id === pref.themeId)) ? pref.themeId : null, mode: pref.mode } };
}

/** Wiederherstellen (synchron, in der Transaktion von restoreCollection): dieselbe Prüfung wie beim Hochladen, Grenze
 * 10 je Konto, neue IDs. Sind eigene Themes gesperrt, werden sie gespeichert, es gilt aber der Standard (Rückfall). */
export function restoreThemes(scoped: UserContext, section: ThemesSection): void {
  const fallback = defaultTheme(scoped.db!);
  const checked = section.items.map(item => {
    const size = new TextEncoder().encode(JSON.stringify(item.theme) ?? '').byteLength;
    if (size > THEME_FILE_MAX_BYTES) fail('THEME_TOO_LARGE');
    return { ...item, theme: accepted(parseTheme(item.theme, { fallback })) };
  });
  // Das Konto hat hier keine eigenen Themes (Leerprüfung in restoreData); nur die Wahl wird ersetzt.
  if (checked.filter(t => t.kind === 'custom').length > 1) fail('INVALID_EXPORT');
  assertRoom(scoped, checked.length);
  const ids = new Map<string, string>();
  for (const item of checked) {
    const data = JSON.stringify(item.theme);
    const row = item.kind === 'custom' ? repo.upsertCustomTheme(scoped, data) : repo.insertOwnTheme(scoped, { kind: 'file', data, createdAt: item.createdAt, updatedAt: item.updatedAt });
    ids.set(item.id, row.id);
  }
  const pref = section.preference;
  if (!pref) return;
  const themeId = pref.themeId === null ? null : ids.get(pref.themeId) ?? (shippedThemes().some(t => t.id === pref.themeId) ? pref.themeId : null);
  repo.setPreferenceRow(scoped, { themeId, mode: pref.mode });
}
