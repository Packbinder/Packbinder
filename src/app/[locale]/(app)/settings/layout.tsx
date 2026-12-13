import type { ReactNode } from 'react';
import { getTranslations } from 'next-intl/server';
import { requirePageUser } from '@/app/_lib/session';
import { PageHeader } from '@/components/app/page-header';
import { SettingsTabs } from '@/components/app/settings-tabs';
import type { Locale } from '@/i18n/routing';

// Einstellungen als Tabs mit eigener Adresse (Spec §8.5, Entscheid Oliver 23.10.2026): Konto, Aussehen, Daten, Addons und,
// nur für Admins, Verwaltung. Jede Seite prüft die Sitzung zusätzlich selbst.
export default async function SettingsLayout({ children, params }: { children: ReactNode; params: Promise<{ locale: string }> }) {
  const locale = (await params).locale as Locale;
  const ctx = await requirePageUser(locale);
  const t = await getTranslations({ locale, namespace: 'settings' });
  return (
    <>
      <PageHeader title={t('title')} />
      <SettingsTabs admin={ctx.role === 'admin'} />
      {children}
    </>
  );
}
