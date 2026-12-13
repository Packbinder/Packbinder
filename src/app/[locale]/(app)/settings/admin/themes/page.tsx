import { getTranslations, setRequestLocale } from 'next-intl/server';
import * as admin from '@/app/_lib/admin-actions';
import { requireAdminPage } from '@/app/_lib/admin-page';
import { AdminThemes } from '@/components/app/admin-themes';
import { Section } from '@/components/app/page-header';
import { previewColors } from '@/components/app/theme-preview';
import { getRuntime } from '@/core/runtime';
import { shippedThemes } from '@/core/themes/shipped';
import { themeSettings } from '@/core/themes/themes';
import type { Locale } from '@/i18n/routing';

/** Unter-Tab „Themes“: welche mitgelieferten Themes Konten wählen können, Standard, eigene Themes erlauben. */
export default async function AdminThemesPage({ params }: { params: Promise<{ locale: Locale }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  await requireAdminPage(locale);
  const t = await getTranslations({ locale, namespace: 'admin' });
  const tt = await getTranslations({ locale, namespace: 'themes' });
  const themes = themeSettings(getRuntime().db);
  return (
    <Section id="themes" title={t('themes')} description={tt('adminLead')}>
      <AdminThemes themes={shippedThemes().map(th => ({ id: th.id, name: th.name[locale], enabled: themes.enabled.includes(th.id), preview: previewColors(th) }))}
        defaultId={themes.defaultId} allowCustom={themes.allowCustom}
        actions={{ enable: admin.setThemeEnabledAction, setDefault: admin.setDefaultThemeAction, allowCustom: admin.setCustomThemesAction }} />
    </Section>
  );
}
