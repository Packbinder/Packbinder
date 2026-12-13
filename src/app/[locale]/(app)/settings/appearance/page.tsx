import { getTranslations, setRequestLocale } from 'next-intl/server';
import { appearanceSettings } from '@/app/_lib/appearance';
import { deleteThemeAction, saveCustomColorsAction, setAppearanceAction } from '@/app/_lib/theme-actions';
import { requirePageUser } from '@/app/_lib/session';
import { Panel } from '@/components/app/settings-panels';
import { AppearanceForm, CustomColorsForm, OwnThemes } from '@/components/app/theme-settings';
import { THEMES_PER_ACCOUNT } from '@/core/themes/format';
import type { Locale } from '@/i18n/routing';

// Tab „Aussehen“ (M5d): Theme, hell oder dunkel, eigene Themes und „Eigene Farben“.
export default async function AppearancePage({ params }: { params: Promise<{ locale: Locale }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const ctx = await requirePageUser(locale);
  const t = await getTranslations({ locale, namespace: 'settings' });
  const tt = await getTranslations({ locale, namespace: 'themes' });
  const look = await appearanceSettings(ctx, locale, tt('customName'));
  return (
    <div className="grid gap-4">
      <Panel title={t('appearance')}>
        <AppearanceForm choices={look.choices} selected={look.selected} mode={look.mode} fellBack={look.fellBack} action={setAppearanceAction} />
      </Panel>
      <Panel title={t('privacyTitle')}>
        <p className="text-body text-muted-foreground">{t('privacyHelp')}</p>
      </Panel>
      <Panel title={tt('own')}>
        <OwnThemes themes={look.own} max={THEMES_PER_ACCOUNT} allowCustom={look.allowCustom} remove={deleteThemeAction} />
      </Panel>
      {look.allowCustom && (
        <Panel title={tt('custom')}>
          <CustomColorsForm bases={look.bases} initial={look.custom} hasCustom={look.hasCustom} action={saveCustomColorsAction} />
        </Panel>
      )}
    </div>
  );
}
