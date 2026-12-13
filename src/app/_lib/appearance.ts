import { previewColors } from '@/components/app/theme-preview';
import type { UserContext } from '@/core/auth/types';
import type { Theme } from '@/core/themes/format';
import { appearance, listThemes, type Appearance } from '@/core/themes/themes';
import type { BaseTheme, ThemeChoice } from '@/components/app/theme-settings';
import type { Locale } from '@/i18n/routing';
import { sessionUser } from './session';

/** Aussehen der Anfrage: Wahl des Kontos, ohne Sitzung oder bei einem Fehler der Standard der Instanz (Spec §4.3). */
export async function pageAppearance(): Promise<Appearance> {
  try {
    return appearance(await sessionUser());
  } catch {
    try { return appearance(null); } catch { return { themeId: '', mode: 'system', css: '' }; }
  }
}

/** Daten für „Aussehen“ in den Einstellungen; Farben sind geprüft, Namen bleiben Text. */
export async function appearanceSettings(ctx: UserContext, locale: Locale, customName: string) {
  const data = await listThemes(ctx);
  const { settings } = data;
  const name = (theme: Theme, kind: 'file' | 'custom' | 'shipped') => (kind === 'custom' ? customName : theme.name[locale]);
  const own = settings.allowCustom ? data.own : [];
  const choices: ThemeChoice[] = [
    ...data.shipped.filter(s => s.enabled).map(s => ({ id: s.id, name: name(s.theme, 'shipped'), kind: 'shipped' as const, isDefault: s.id === settings.defaultId, preview: previewColors(s.theme), lowContrast: false })),
    ...own.map(o => ({ id: o.id, name: name(o.theme, o.kind), kind: o.kind, isDefault: false, preview: previewColors(o.theme), lowContrast: o.warnings.length > 0 })),
  ];
  const chosenAvailable = choices.some(c => c.id === data.preference.themeId);
  const selected = chosenAvailable ? data.preference.themeId! : settings.defaultId;
  // Gespeicherte Wahl gibt es nicht mehr (ausgeschaltet, gesperrt): sichtbarer Rückfall auf den Standard.
  const fellBack = data.preference.themeId !== null && !chosenAvailable;
  const bases: BaseTheme[] = data.shipped.filter(s => s.enabled).map(s => ({ id: s.id, name: s.theme.name[locale], theme: s.theme }));
  const custom = data.own.find(o => o.kind === 'custom');
  const startBase = bases.find(b => b.id === selected) ?? bases.find(b => b.id === settings.defaultId) ?? bases[0];
  return {
    choices, selected, fellBack, mode: data.preference.mode, allowCustom: settings.allowCustom, bases,
    custom: { base: startBase.id, modes: custom ? custom.theme.modes : startBase.theme.modes },
    hasCustom: !!custom,
    own: data.own.map(o => ({ id: o.id, name: name(o.theme, o.kind), lowContrast: o.warnings.length > 0 })),
  };
}
