import { afterEach, describe, expect, test, vi } from 'vitest';
import calm from '../../../modules/themes/calm/theme.json';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { THEME_FILE_MAX_BYTES, THEMES_PER_ACCOUNT } from './format';
import { appearance, deleteTheme, listThemes, ownThemeFile, saveCustomColors, setAppearance, setCustomThemesAllowed, setDefaultTheme, setThemeEnabled, themeSettings, uploadTheme } from './themes';

const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());
const bytes = (value: unknown) => new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value));
const file = (patch: Record<string, unknown> = {}) => ({ ...structuredClone(calm), id: 'shared-theme', name: { de: 'Geteilt', en: 'Shared' }, ...patch });
const withLight = (token: string, value: string) => { const f = file(); (f.modes.light as Record<string, string>)[token] = value; return f; };
const code = async (work: Promise<unknown>) => work.then(() => 'ok', (error: { body?: { code?: string } }) => error.body?.code ?? String(error));

describe('own themes', () => {
  test('upload, select, download in A and upload again in B; B never sees A', async () => {
    const d = await collectionDb(tmp(), cleanup);
    const { id, warnings } = await uploadTheme(d.b, bytes(file()));
    expect(warnings).toEqual([]);
    await setAppearance(d.b, { themeId: id, mode: 'dark' });
    const look = appearance(d.b);
    expect(look).toMatchObject({ themeId: 'own', mode: 'dark' });
    expect(look.css).toContain('[data-theme="own"]');
    const download = ownThemeFile(d.b, id);
    expect(download.name).toBe('shared-theme.json');
    const again = await uploadTheme(d.c, bytes(download.body));
    expect((await listThemes(d.c)).own.map(t => t.id)).toEqual([again.id]);
    expect((await listThemes(d.c)).own.map(t => t.id)).not.toContain(id);
    expect(await code(setAppearance(d.c, { themeId: id, mode: 'light' }))).toBe('NOT_FOUND');
    expect(() => ownThemeFile(d.c, id)).toThrow();
    expect(await code(deleteTheme(d.c, id))).toBe('NOT_FOUND');
    expect(appearance(d.c)).toMatchObject({ themeId: 'calm', mode: 'system' });
    expect((await listThemes(d.b)).own).toHaveLength(1);
  });
  test.each([
    ['url()', bytes(withLight('background', 'url(https://example.test/x)'))],
    ['closing style tag', bytes(withLight('background', '</style><script>x</script>'))],
    ['semicolon', bytes(withLight('background', '#ffffff;color:red'))],
    ['closing brace', bytes(withLight('background', '#ffffff}body{x:y'))],
    ['expression', bytes(withLight('background', 'calc(1px + 2px)'))],
    ['unknown token', bytes({ ...file(), modes: { ...file().modes, light: { ...file().modes.light, shadow: '#000000' } } })],
    ['css text', bytes('body { background: red }')],
  ])('rejects %s and stores nothing', async (_label, body) => {
    const d = await collectionDb(tmp(), cleanup);
    expect(await code(uploadTheme(d.b, body))).toBe('THEME_INVALID');
    expect((await listThemes(d.b)).own).toEqual([]);
  });
  test('rejects a file above 16 KiB before parsing', async () => {
    const d = await collectionDb(tmp(), cleanup);
    expect(await code(uploadTheme(d.b, new Uint8Array(THEME_FILE_MAX_BYTES + 1)))).toBe('THEME_TOO_LARGE');
  });
  test('missing tokens come from the instance default; theme names never reach CSS', async () => {
    const d = await collectionDb(tmp(), cleanup);
    const partial = file({ name: { de: '</style><script>alert(1)</script>', en: 'x' } }) as Record<string, unknown>;
    delete (partial.modes as { light: Record<string, string> }).light.primary; delete partial.font;
    const { id } = await uploadTheme(d.b, bytes(partial));
    const own = (await listThemes(d.b)).own[0];
    expect(own.theme.modes.light.primary).toBe(calm.modes.light.primary);
    expect(own.theme.name.de).toBe('</style><script>alert(1)</script>');
    await setAppearance(d.b, { themeId: id, mode: 'system' });
    expect(appearance(d.b).css).not.toMatch(/script|style|alert/);
  });
  test('low contrast warns and still saves', async () => {
    const d = await collectionDb(tmp(), cleanup);
    const { id, warnings } = await uploadTheme(d.b, bytes(withLight('foreground', '#fafbfa')));
    expect(warnings).toContainEqual(expect.objectContaining({ mode: 'light', foreground: 'foreground', background: 'background' }));
    expect((await listThemes(d.b)).own.map(t => t.id)).toEqual([id]);
  });
  test('at most ten own themes, custom colours count', async () => {
    const d = await collectionDb(tmp(), cleanup);
    await saveCustomColors(d.b, { base: 'calm', colors: { light: { primary: '#123456' } } });
    for (let i = 1; i < THEMES_PER_ACCOUNT; i++) await uploadTheme(d.b, bytes(file()));
    expect(await code(uploadTheme(d.b, bytes(file())))).toBe('THEME_LIMIT');
    // Changing the existing custom colours is not a new theme.
    await saveCustomColors(d.b, { base: 'calm', colors: { light: { primary: '#654321' } } });
    expect((await listThemes(d.b)).own).toHaveLength(THEMES_PER_ACCOUNT);
  });
  test('custom colours: one theme, validated, based on a shipped theme', async () => {
    const d = await collectionDb(tmp(), cleanup);
    const first = await saveCustomColors(d.b, { base: 'album', colors: { light: { primary: '#ABCDEF' }, dark: { background: '#000000' } } });
    const second = await saveCustomColors(d.b, { base: 'album', colors: { light: { primary: '#abcdee' } } });
    expect(second.id).toBe(first.id);
    const [own] = (await listThemes(d.b)).own;
    expect(own.kind).toBe('custom');
    expect(own.theme.modes.light.primary).toBe('#abcdee');
    expect(await code(saveCustomColors(d.b, { base: 'album', colors: { light: { primary: 'red' } } }))).toBe('THEME_INVALID');
    expect(await code(saveCustomColors(d.b, { base: 'album', colors: { light: { shadow: '#000000' } } as never }))).toBe('THEME_INVALID');
    expect(await code(saveCustomColors(d.b, { base: 'nope', colors: {} }))).toBe('NOT_FOUND');
  });
  test('delete removes the theme and the choice falls back to the default', async () => {
    const d = await collectionDb(tmp(), cleanup);
    const { id } = await uploadTheme(d.b, bytes(file()));
    await setAppearance(d.b, { themeId: id, mode: 'light' });
    await deleteTheme(d.b, id);
    expect(appearance(d.b)).toMatchObject({ themeId: 'calm', mode: 'light' });
  });
  test('mode must be light, dark or system', async () => {
    const d = await collectionDb(tmp(), cleanup);
    expect(await code(setAppearance(d.b, { themeId: null, mode: 'sepia' as never }))).toBe('THEME_INVALID');
  });
});

describe('instance settings', () => {
  test('defaults: both shipped themes on, calm is default, own themes allowed', async () => {
    const d = await collectionDb(tmp(), cleanup);
    expect(themeSettings(d.db)).toEqual({ enabled: ['calm', 'album'], defaultId: 'calm', allowCustom: true });
    expect(appearance(null, d.db)).toEqual({ themeId: 'calm', mode: 'system', css: '' });
  });
  test('only admins change them', async () => {
    const d = await collectionDb(tmp(), cleanup);
    expect(await code(setThemeEnabled(d.b, 'album', false))).toBe('FORBIDDEN');
    expect(await code(setDefaultTheme(d.b, 'album'))).toBe('FORBIDDEN');
    expect(await code(setCustomThemesAllowed(d.b, false))).toBe('FORBIDDEN');
  });
  test('switching off a chosen theme or locking own themes falls back to the default; own themes stay stored', async () => {
    const d = await collectionDb(tmp(), cleanup);
    await setAppearance(d.b, { themeId: 'album', mode: 'dark' });
    expect(appearance(d.b).themeId).toBe('album');
    await setThemeEnabled(d.a, 'album', false);
    expect(appearance(d.b)).toMatchObject({ themeId: 'calm', mode: 'dark' });
    expect(await code(setAppearance(d.b, { themeId: 'album', mode: 'dark' }))).toBe('NOT_FOUND');
    const { id } = await uploadTheme(d.c, bytes(file()));
    await setAppearance(d.c, { themeId: id, mode: 'system' });
    await setCustomThemesAllowed(d.a, false);
    expect(appearance(d.c)).toMatchObject({ themeId: 'calm', css: '' });
    expect((await listThemes(d.c)).own.map(t => t.id)).toEqual([id]);
    expect(await code(uploadTheme(d.c, bytes(file())))).toBe('THEMES_LOCKED');
    expect(await code(saveCustomColors(d.c, { base: 'calm', colors: {} }))).toBe('THEMES_LOCKED');
    await setCustomThemesAllowed(d.a, true);
    expect(appearance(d.c).themeId).toBe('own');
  });
  test('the default must be an enabled shipped theme and cannot be switched off', async () => {
    const d = await collectionDb(tmp(), cleanup);
    expect(await code(setThemeEnabled(d.a, 'calm', false))).toBe('THEME_DEFAULT_REQUIRED');
    await setThemeEnabled(d.a, 'album', false);
    expect(await code(setDefaultTheme(d.a, 'album'))).toBe('NOT_FOUND');
    await setThemeEnabled(d.a, 'album', true);
    await setDefaultTheme(d.a, 'album');
    expect(appearance(d.c).themeId).toBe('album');
    await setThemeEnabled(d.a, 'calm', false);
    expect(themeSettings(d.db)).toEqual({ enabled: ['album'], defaultId: 'album', allowCustom: true });
  });
  test('the default theme fills missing tokens on upload', async () => {
    const d = await collectionDb(tmp(), cleanup);
    await setDefaultTheme(d.a, 'album');
    const partial = file() as Record<string, unknown>; delete (partial.modes as { dark: Record<string, string> }).dark.primary;
    await uploadTheme(d.b, bytes(partial));
    const album = (await listThemes(d.b)).shipped.find(t => t.id === 'album')!;
    expect((await listThemes(d.b)).own[0].theme.modes.dark.primary).toBe(album.theme.modes.dark.primary);
  });
});
