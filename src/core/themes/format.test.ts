import { describe, expect, test } from 'vitest';
import { COLOR_TOKENS, THEME_FILE_MAX_BYTES, THEME_FORMAT_VERSION, contrastFailures, contrastRatio, parseTheme, parseThemeFile, themeCss } from './format';

const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;
function mode(fg = '#111111', bg = '#ffffff') {
  return Object.fromEntries(COLOR_TOKENS.map(t => [t, t === 'destructive-foreground' ? bg : /foreground$/.test(t) || t === 'destructive' || t === 'ring' || t === 'border' || t.startsWith('chart-') ? fg : bg]));
}
function theme(extra: Record<string, unknown> = {}) {
  return { format: THEME_FORMAT_VERSION, id: 'test-theme', name: { de: 'Test', en: 'Test' }, modes: { light: mode(), dark: mode('#f0f0f0', '#101010') }, radius: 8, density: 'compact', font: 'inter', ...extra };
}

describe('theme format', () => {
  test('accepts a complete theme and normalises colours to lower case', () => {
    const t = theme(); (t.modes.light as Record<string, string>).background = '#FFFFFF';
    const r = parseTheme(t);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.theme.modes.light.background).toBe('#ffffff');
  });
  test.each([
    ['unknown token', { modes: { light: { ...mode(), shadow: '#000000' }, dark: mode() } }],
    ['url()', { modes: { light: { ...mode(), background: 'url(x)' }, dark: mode() } }],
    ['short hex', { modes: { light: { ...mode(), background: '#fff' }, dark: mode() } }],
    ['css expression', { modes: { light: { ...mode(), background: 'var(--x)' }, dark: mode() } }],
    ['bad id', { id: 'Bad Id' }],
    ['long name', { name: { de: 'x'.repeat(61), en: 'x' } }],
    ['radius above 24', { radius: 25 }],
    ['fractional radius', { radius: 2.5 }],
    ['unknown density', { density: 'cosy' }],
    ['unknown font', { font: 'comic' }],
    ['nested extra key', { extra: { a: 1 } }],
    ['older format', { format: 0 }],
  ])('rejects %s', (_label, patch) => {
    expect(parseTheme(theme(patch)).ok).toBe(false);
  });
  test('missing tokens come from the fallback theme', () => {
    const base = parseTheme(theme());
    if (!base.ok) throw new Error('base');
    const light = { ...mode() } as Record<string, string>; delete light.primary;
    const r = parseTheme(theme({ modes: { light, dark: mode() } }), { fallback: base.theme });
    expect(r.ok && r.theme.modes.light.primary).toBe(base.theme.modes.light.primary);
    expect(parseTheme(theme({ modes: { light, dark: mode() } })).ok).toBe(false);
  });
  test('unknown tokens of a newer format are dropped, same format rejects them', () => {
    const light = { ...mode(), 'future-token': '#123456' };
    expect(parseTheme(theme({ modes: { light, dark: mode() } })).ok).toBe(false);
    const r = parseTheme(theme({ format: THEME_FORMAT_VERSION + 1, modes: { light, dark: mode() }, futureKey: 3 }));
    expect(r.ok).toBe(true);
    if (r.ok) { expect(r.theme.format).toBe(THEME_FORMAT_VERSION); expect(r.theme.modes.light).not.toHaveProperty('future-token'); }
  });
  test('file size is checked before parsing', () => {
    const big = new TextEncoder().encode(' '.repeat(THEME_FILE_MAX_BYTES + 1));
    expect(parseThemeFile(big)).toEqual({ ok: false, code: 'THEME_TOO_LARGE' });
    expect(parseThemeFile(new TextEncoder().encode('{'))).toEqual({ ok: false, code: 'THEME_INVALID' });
    expect(parseThemeFile(new TextEncoder().encode(JSON.stringify(theme()))).ok).toBe(true);
  });
  test('contrast ratio follows WCAG', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
  });
  test('contrast check names failing pairs per mode', () => {
    const r = parseTheme(theme());
    if (!r.ok) throw new Error('parse');
    expect(contrastFailures(r.theme)).toEqual([]);
    const weak = structuredClone(r.theme); weak.modes.dark['muted-foreground'] = hex(0x1a1a1a);
    expect(contrastFailures(weak).map(f => `${f.mode}:${f.foreground}/${f.background}`)).toEqual(['dark:muted-foreground/background', 'dark:muted-foreground/muted']);
  });
  test('css contains only known variables with normalised values', () => {
    const r = parseTheme(theme());
    if (!r.ok) throw new Error('parse');
    const css = themeCss(r.theme);
    expect(css).toContain('[data-theme="test-theme"]{');
    expect(css).toContain('--background:#ffffff;');
    expect(css).toContain('[data-theme="test-theme"][data-mode="dark"]{');
    expect(css).toContain('--radius:8px;');
    expect(css).not.toMatch(/Test|url\(|[<>]/);
    const names = [...css.matchAll(/--([a-z0-9-]+):/g)].map(m => m[1]);
    expect(new Set(names)).toEqual(new Set([...COLOR_TOKENS, 'radius', 'density-spacing', 'font-body']));
  });
});
