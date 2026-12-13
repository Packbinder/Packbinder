import { z } from 'zod';

// Theme-Vertrag (Spec §4.3, Plan M5 D1). Ein Theme ist nur Werte: feste Token-Namen, Farben als #rrggbb.
export const THEME_FORMAT_VERSION = 1;
export const THEME_FILE_MAX_BYTES = 16 * 1024;
export const THEMES_PER_ACCOUNT = 10;

export const COLOR_TOKENS = [
  'background', 'foreground', 'card', 'card-foreground', 'popover', 'popover-foreground',
  'primary', 'primary-foreground', 'secondary', 'secondary-foreground', 'muted', 'muted-foreground',
  'accent', 'accent-foreground', 'destructive', 'destructive-foreground', 'border', 'input', 'ring',
  'chart-1', 'chart-2', 'chart-3', 'chart-4', 'chart-5',
  'sidebar', 'sidebar-foreground', 'sidebar-primary', 'sidebar-primary-foreground', 'sidebar-accent',
  'sidebar-accent-foreground', 'sidebar-border', 'sidebar-ring',
] as const;
export type ColorToken = typeof COLOR_TOKENS[number];
export const THEME_FONTS = ['system', 'inter', 'atkinson'] as const;
export const THEME_DENSITIES = ['compact', 'normal'] as const;
export const THEME_MODES = ['light', 'dark'] as const;
export type ThemeMode = typeof THEME_MODES[number];

// Text braucht 4,5:1 (WCAG AA), Bedienelemente und Linien 3:1.
export const TEXT_PAIRS: readonly (readonly [ColorToken, ColorToken])[] = [
  ['foreground', 'background'], ['card-foreground', 'card'], ['popover-foreground', 'popover'],
  ['primary-foreground', 'primary'], ['secondary-foreground', 'secondary'], ['accent-foreground', 'accent'],
  ['destructive-foreground', 'destructive'], ['muted-foreground', 'background'], ['muted-foreground', 'muted'],
  ['destructive', 'background'], ['sidebar-foreground', 'sidebar'],
];
export const UI_PAIRS: readonly (readonly [ColorToken, ColorToken])[] = [
  ['ring', 'background'], ['border', 'background'],
  ['chart-1', 'background'], ['chart-2', 'background'], ['chart-3', 'background'], ['chart-4', 'background'], ['chart-5', 'background'],
];

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/).transform(v => v.toLowerCase());
const name = z.string().trim().min(1).max(60);
const modeShape = Object.fromEntries(COLOR_TOKENS.map(t => [t, color])) as Record<ColorToken, typeof color>;
const modeSchema = z.strictObject(modeShape);
const themeSchema = z.strictObject({
  format: z.literal(THEME_FORMAT_VERSION),
  id: z.string().regex(/^[a-z][a-z0-9-]{1,30}$/),
  name: z.strictObject({ de: name, en: name }),
  modes: z.strictObject({ light: modeSchema, dark: modeSchema }),
  radius: z.number().int().min(0).max(24),
  density: z.enum(THEME_DENSITIES),
  font: z.enum(THEME_FONTS),
});
export type Theme = z.output<typeof themeSchema>;
export type ThemeParse = { ok: true; theme: Theme } | { ok: false; code: 'THEME_INVALID' | 'THEME_TOO_LARGE'; issues?: string[] };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const TOP_KEYS = ['format', 'id', 'name', 'modes', 'radius', 'density', 'font'] as const;

/** Prüft und normalisiert ein Theme. Fehlende Werte kommen aus `fallback` (Standard-Theme der Instanz);
 * unbekannte Schlüssel einer neueren Formatversion werden verworfen, sonst abgelehnt. */
export function parseTheme(input: unknown, opts: { fallback?: Theme } = {}): ThemeParse {
  if (!isRecord(input) || typeof input.format !== 'number' || !Number.isInteger(input.format) || input.format < THEME_FORMAT_VERSION) return { ok: false, code: 'THEME_INVALID' };
  const newer = input.format > THEME_FORMAT_VERSION;
  const pick = (src: Record<string, unknown>, keys: readonly string[]) => newer ? Object.fromEntries(keys.filter(k => k in src).map(k => [k, src[k]])) : { ...src };
  const top: Record<string, unknown> = pick(input, TOP_KEYS);
  top.format = THEME_FORMAT_VERSION;
  const fb = opts.fallback;
  const modes = isRecord(top.modes) ? pick(top.modes, THEME_MODES) : top.modes;
  if (isRecord(modes)) {
    for (const m of THEME_MODES) {
      const given = isRecord(modes[m]) ? pick(modes[m], COLOR_TOKENS) : modes[m];
      modes[m] = fb && (given === undefined || isRecord(given)) ? { ...fb.modes[m], ...(given ?? {}) } : given;
    }
    top.modes = modes;
  } else if (fb && modes === undefined) top.modes = structuredClone(fb.modes);
  if (fb) for (const k of ['radius', 'density', 'font'] as const) if (top[k] === undefined) top[k] = fb[k];
  const r = themeSchema.safeParse(top);
  return r.success ? { ok: true, theme: r.data } : { ok: false, code: 'THEME_INVALID', issues: r.error.issues.map(i => i.path.join('.')) };
}

/** Datei-Weg: Größengrenze vor dem Parsen (Spec §4.3). */
export function parseThemeFile(bytes: Uint8Array, opts: { fallback?: Theme } = {}): ThemeParse {
  if (bytes.byteLength > THEME_FILE_MAX_BYTES) return { ok: false, code: 'THEME_TOO_LARGE' };
  let json: unknown;
  try { json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { return { ok: false, code: 'THEME_INVALID' }; }
  return parseTheme(json, opts);
}

function luminance(hex: string): number {
  const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
export function contrastRatio(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
export type ContrastFailure = { mode: ThemeMode; foreground: ColorToken; background: ColorToken; ratio: number; min: number };
export function contrastFailures(theme: Theme): ContrastFailure[] {
  const out: ContrastFailure[] = [];
  for (const mode of THEME_MODES) for (const [pairs, min] of [[TEXT_PAIRS, 4.5], [UI_PAIRS, 3]] as const) for (const [fg, bg] of pairs) {
    const ratio = contrastRatio(theme.modes[mode][fg], theme.modes[mode][bg]);
    if (ratio < min) out.push({ mode, foreground: fg, background: bg, ratio: Math.round(ratio * 100) / 100, min });
  }
  return out;
}

const FONT_STACK: Record<Theme['font'], string> = {
  system: 'ui-sans-serif, system-ui, sans-serif',
  inter: 'var(--font-inter), ui-sans-serif, system-ui, sans-serif',
  atkinson: 'var(--font-atkinson), ui-sans-serif, system-ui, sans-serif',
};
const SPACING: Record<Theme['density'], string> = { compact: '0.225rem', normal: '0.25rem' };

/** Einziger Weg von Theme-Werten in CSS: bekannte Variablen, normalisierte Werte, kein Text aus dem Theme. */
export function themeCss(theme: Theme): string {
  const vars = (m: ThemeMode) => COLOR_TOKENS.map(t => `--${t}:${theme.modes[m][t]};`).join('') + `color-scheme:${m};`;
  const sel = `[data-theme="${theme.id}"]`;
  return `${sel}{${vars('light')}--radius:${theme.radius}px;--density-spacing:${SPACING[theme.density]};--font-body:${FONT_STACK[theme.font]};}`
    + `${sel}[data-mode="dark"]{${vars('dark')}}`
    + `@media (prefers-color-scheme:dark){${sel}:not([data-mode="light"]){${vars('dark')}}}`;
}

// „Eigene Farben“ (Plan M5d): ein mitgeliefertes Theme als Grundlage, geänderte Farben darüber. Rein, damit die Vorschau im
// Browser dieselbe Prüfung zeigt wie der Server beim Speichern.
const CUSTOM_ID = 'custom-colors';
const CUSTOM_NAME = { de: 'Eigene Farben', en: 'Custom colors' };
export type CustomColorsInput = { base: string; colors: Partial<Record<'light' | 'dark', Partial<Record<ColorToken, string>>>> };
/** Baut das Theme „Eigene Farben“ aus einem eingeschalteten mitgelieferten Theme und geänderten Farben. */
export function customColorsTheme(input: CustomColorsInput, base: Theme): ThemeParse {
  const colors = input?.colors && typeof input.colors === 'object' ? input.colors : {};
  const modes = Object.fromEntries(THEME_MODES.map(m => [m, { ...base.modes[m], ...(colors[m] ?? {}) }]));
  return parseTheme({ format: THEME_FORMAT_VERSION, id: CUSTOM_ID, name: CUSTOM_NAME, modes, radius: base.radius, density: base.density, font: base.font });
}
