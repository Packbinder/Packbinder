import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import calm from '../../../modules/themes/calm/theme.json';
import de from '../../../messages/de.json';
import en from '../../../messages/en.json';
import { parseTheme, type Theme } from '@/core/themes/format';
vi.mock('@/i18n/navigation', () => ({ useRouter: () => ({ refresh() {}, replace() {} }) }));
import { AppearanceForm, CustomColorsEditor as CustomColorsForm, OwnThemes, customDraft } from './theme-settings';

const html = (node: ReactNode, locale: 'de' | 'en' = 'de') =>
  renderToStaticMarkup(<NextIntlClientProvider locale={locale} messages={locale === 'de' ? de : en} timeZone="UTC">{node}</NextIntlClientProvider>);
const ok = async () => ({ ok: true as const, data: {} });
const evil = '</style><script>alert(1)</script><img src=x onerror=alert(1)>';
const theme = (() => { const r = parseTheme(calm); if (!r.ok) throw new Error('calm'); return r.theme; })();

test('theme names are rendered as text only, never as markup or attributes', () => {
  const out = html(<>
    <AppearanceForm choices={[{ id: 'x', name: evil, kind: 'file', isDefault: false, preview: { light: { background: '#ffffff', card: '#ffffff', primary: '#000000' }, dark: { background: '#000000', card: '#111111', primary: '#ffffff' } }, lowContrast: true }]} selected="x" mode="system" action={ok} />
    <OwnThemes themes={[{ id: 'x', name: evil, lowContrast: false }]} max={10} allowCustom remove={ok} />
  </>);
  expect(out).not.toContain('<script>');
  expect(out).not.toContain('<img');
  expect(out).toContain('&lt;/style&gt;&lt;script&gt;');
  expect(out).toContain('Kontrast unter AA');
});
test('locked own themes hide the upload and say why, in both languages', () => {
  expect(html(<OwnThemes themes={[]} max={10} allowCustom={false} remove={ok} />)).toContain('gesperrt');
  expect(html(<OwnThemes themes={[]} max={10} allowCustom={false} remove={ok} />, 'en')).toContain('locked');
  expect(html(<OwnThemes themes={[]} max={10} allowCustom remove={ok} />)).toContain('Theme-Datei hochladen');
});
test('custom colours preview the checked values and warn below AA', () => {
  const low: Theme = structuredClone(theme); low.modes.light.foreground = low.modes.light.background;
  const save = async () => ({ ok: true as const, data: { id: 'c', warnings: [] } });
  const out = html(<CustomColorsForm bases={[{ id: 'calm', name: 'Ruhig', theme }]} initial={{ base: 'calm', modes: low.modes }} hasCustom action={save} />);
  expect(out).toContain('data-testid="theme-preview"');
  expect(out).toContain(`--foreground:${low.modes.light.background}`);
  expect(out).toContain('Kontrast unter WCAG AA');
  expect(out).toContain('Text auf Hintergrund');
  const fine = html(<CustomColorsForm bases={[{ id: 'calm', name: 'Ruhig', theme }]} initial={{ base: 'calm', modes: theme.modes }} hasCustom={false} action={save} />);
  expect(fine).not.toContain('Kontrast unter WCAG AA');
});

test('a stored choice that is gone shows the fallback note; a valid one does not', () => {
  const choices = [{ id: 'calm', name: 'Ruhig', kind: 'shipped' as const, isDefault: true, preview: { light: { background: '#ffffff', card: '#ffffff', primary: '#000000' }, dark: { background: '#000000', card: '#111111', primary: '#ffffff' } }, lowContrast: false }];
  expect(html(<AppearanceForm choices={choices} selected="calm" mode="system" fellBack action={ok} />)).toContain('Es gilt das Standard-Theme');
  expect(html(<AppearanceForm choices={choices} selected="calm" mode="system" action={ok} />)).not.toContain('Es gilt das Standard-Theme');
});
test('a held custom-colours draft counts only if it passes the same check', () => {
  const bases = [{ id: 'calm', name: 'Ruhig', theme }];
  const modes = structuredClone(theme.modes); modes.light.primary = '#123456';
  expect(customDraft({ base: 'calm', modes, editing: 'dark' }, bases)).toMatchObject({ base: 'calm', editing: 'dark', modes: { light: { primary: '#123456' } } });
  expect(customDraft({ base: 'other', modes }, bases)).toBeNull();
  const bad = structuredClone(modes); bad.light.primary = 'url(x)';
  expect(customDraft({ base: 'calm', modes: bad }, bases)).toBeNull();
  expect(customDraft({ base: 'calm', modes: { light: { glow: '#000000' } } }, bases)).toBeNull();
});
