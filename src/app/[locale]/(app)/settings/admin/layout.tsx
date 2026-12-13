import type { ReactNode } from 'react';
import { getTranslations } from 'next-intl/server';
import { requireAdminPage } from '@/app/_lib/admin-page';
import { AdminTabs } from '@/components/app/settings-tabs';
import type { Locale } from '@/i18n/routing';

// Tab „Verwaltung“ mit Unter-Tabs (Entscheid Oliver 23.10.2026): Instanz, Konten, Prüflisten, Themes, Protokoll und Mail.
export default async function AdminLayout({ children, params }: { children: ReactNode; params: Promise<{ locale: string }> }) {
  const locale = (await params).locale as Locale;
  await requireAdminPage(locale);
  const t = await getTranslations({ locale, namespace: 'admin' });
  return (
    <>
      <AdminTabs />
      <p className="text-small text-muted-foreground">{t('lead')}</p>
      {children}
    </>
  );
}
