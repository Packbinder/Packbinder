import { expect, test } from 'vitest';
import calm from '../../../modules/themes/calm/theme.json';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { THEME_FILE_MAX_BYTES, THEMES_PER_ACCOUNT } from '../themes/format';
import { appearance, listThemes, saveCustomColors, setAppearance, setCustomThemesAllowed, uploadTheme } from '../themes/themes';
import { addEntry } from '../collection/commands';
import { exportCollection } from './export';
import { exportSchema } from './format';
import { restoreCollection } from './restore';

// Spec §12 Punkt 10 und §8.5: Themes reisen im Export mit und laufen beim Wiederherstellen durch dieselbe Prüfung.
const tmp = useTmpDir(); const cleanup = useCleanup();
const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const shared = () => ({ ...structuredClone(calm), id: 'shared-theme', name: { de: 'Geteilt', en: 'Shared' } });
const code = async (work: Promise<unknown>) => work.then(() => 'ok', (error: { body?: { code?: string } }) => error.body?.code ?? String(error));

async function exported() {
  const d = await collectionDb(tmp(), cleanup);
  const file = await uploadTheme(d.a, bytes(shared()));
  await saveCustomColors(d.a, { base: 'calm', colors: { light: { primary: '#0a5a55' } } });
  await setAppearance(d.a, { themeId: file.id, mode: 'dark' });
  await addEntry(d.a, d.input);
  return { d, file, doc: await exportCollection(d.a) };
}

test('themes and the choice travel with the export and restore with new ids', async () => {
  const { d, file, doc } = await exported();
  expect(exportSchema.safeParse(doc).success).toBe(true);
  expect(doc.themes?.items.map(t => t.kind).sort()).toEqual(['custom', 'file']);
  expect(doc.themes?.preference).toEqual({ themeId: file.id, mode: 'dark' });
  const result = await restoreCollection(d.b, JSON.stringify(doc));
  expect(result.warnings).toEqual([]);
  const own = (await listThemes(d.b)).own;
  expect(own.map(t => t.kind).sort()).toEqual(['custom', 'file']);
  expect(own.every(t => t.id !== file.id)).toBe(true);
  expect(own.find(t => t.kind === 'custom')!.theme.modes.light.primary).toBe('#0a5a55');
  expect(appearance(d.b)).toMatchObject({ themeId: 'own', mode: 'dark' });
  expect((await listThemes(d.b)).preference.themeId).toBe(own.find(t => t.kind === 'file')!.id);
  // A keeps its own themes; B's restore did not touch them.
  expect((await listThemes(d.a)).own.map(t => t.id)).toContain(file.id);
});
test('an export without the themes section still restores', async () => {
  const { d, doc } = await exported();
  const { themes: _themes, ...old } = doc; void _themes;
  await restoreCollection(d.b, JSON.stringify(old));
  expect((await listThemes(d.b)).own).toEqual([]);
});
test('choosing a theme or mode before restoring keeps the account empty', async () => {
  const { d, doc } = await exported();
  await setAppearance(d.b, { themeId: 'album', mode: 'light' });
  await restoreCollection(d.b, JSON.stringify(doc));
  expect((await listThemes(d.b)).preference.mode).toBe('dark');
});
const colour = (value: string) => { const t = shared(); (t.modes.light as Record<string, string>).background = value; return t; };
test.each([
  ['url()', colour('url(https://example.test/x)'), 'THEME_INVALID'],
  ['css', colour('#ffffff;}body{background:red'), 'THEME_INVALID'],
  ['closing style tag', colour('</style>'), 'THEME_INVALID'],
  ['unknown token', { ...shared(), modes: { ...shared().modes, dark: { ...shared().modes.dark, glow: '#ffffff' } } }, 'THEME_INVALID'],
  ['free text', 'body { color: red }', 'THEME_INVALID'],
  ['oversize', { ...shared(), name: { de: 'x', en: 'y' }, padding: 'x'.repeat(THEME_FILE_MAX_BYTES) }, 'THEME_TOO_LARGE'],
])('restore rejects a theme with %s and restores nothing', async (_label, theme, expected) => {
  const { d, doc } = await exported();
  doc.themes!.items[0].theme = theme;
  expect(await code(restoreCollection(d.b, JSON.stringify(doc)))).toBe(expected);
  expect((await listThemes(d.b)).own).toEqual([]);
  expect((await exportCollection(d.b)).entries).toEqual([]);
});
test('restore keeps the limit of ten own themes', async () => {
  const { d, doc } = await exported();
  doc.themes!.items = Array.from({ length: THEMES_PER_ACCOUNT + 1 }, (_, i) => ({ ...doc.themes!.items.find(t => t.kind === 'file')!, id: `t${i}` }));
  doc.themes!.preference = null;
  expect(await code(restoreCollection(d.b, JSON.stringify(doc)))).toBe('THEME_LIMIT');
});
test('restore with locked own themes stores them and shows the instance default', async () => {
  const { d, doc } = await exported();
  await setCustomThemesAllowed(d.a, false);
  await restoreCollection(d.b, JSON.stringify(doc));
  expect((await listThemes(d.b)).own).toHaveLength(2);
  expect(appearance(d.b)).toMatchObject({ themeId: 'calm', css: '' });
});
test('a preference pointing at an unknown theme becomes the default', async () => {
  const { d, doc } = await exported();
  doc.themes!.preference = { themeId: 'not-there', mode: 'light' };
  await restoreCollection(d.b, JSON.stringify(doc));
  expect((await listThemes(d.b)).preference).toEqual({ themeId: null, mode: 'light' });
});
// Nachbesserung PR #41 (Codex, medium): Nur die bloße Wahl zählt nicht als Inhalt; eigene Themes (auch „Eigene Farben“)
// machen das Konto nicht leer, Wiederherstellen wird abgewiesen und überschreibt nichts.
test.each(['custom', 'file'])('an account with own themes (%s) is not empty: restore is rejected and nothing changes', async kind => {
  const { d, doc } = await exported();
  if (kind === 'custom') await saveCustomColors(d.b, { base: 'album', colors: { light: { primary: '#123123' } } });
  else await uploadTheme(d.b, bytes(shared()));
  const before = await listThemes(d.b);
  expect(await code(restoreCollection(d.b, JSON.stringify(doc)))).toBe('ACCOUNT_NOT_EMPTY');
  expect(await listThemes(d.b)).toEqual(before);
  expect((await exportCollection(d.b)).entries).toEqual([]);
});
