'use client';
import { useTranslations } from 'next-intl';
import { TabBar, type TabItem } from './tab-bar';

/** Tabs der Einstellungen (Spec §8.5, Entscheid Oliver 23.10.2026); „Verwaltung“ nur für Admins. */
export function SettingsTabs({ admin }: { admin: boolean }) {
  const t = useTranslations('settings');
  const items: TabItem[] = [
    { key: 'account', href: '/settings/account', label: t('tabAccount') },
    { key: 'appearance', href: '/settings/appearance', label: t('tabAppearance') },
    { key: 'data', href: '/settings/data', label: t('tabData') },
    { key: 'addons', href: '/settings/addons', label: t('tabAddons') },
    ...(admin ? [{ key: 'admin', href: '/settings/admin', label: t('tabAdmin') } satisfies TabItem] : []),
  ];
  return <TabBar label={t('tabsLabel')} items={items} variant="main" />;
}

/** Unter-Tabs der Verwaltung, je eine Adresse; die Logik der Abschnitte bleibt wie zuvor auf der einen Seite. */
export function AdminTabs() {
  const t = useTranslations('admin');
  const items: TabItem[] = [
    { key: 'instance', href: '/settings/admin', label: t('tabInstance') },
    { key: 'accounts', href: '/settings/admin/accounts', label: t('tabAccounts') },
    { key: 'review', href: '/settings/admin/review', label: t('tabReview') },
    { key: 'ideas', href: '/settings/admin/ideas', label: t('tabIdeas') },
    { key: 'themes', href: '/settings/admin/themes', label: t('tabThemes') },
    { key: 'components', href: '/settings/admin/components', label: t('tabComponents') },
    { key: 'log', href: '/settings/admin/log', label: t('tabLog') },
  ];
  return <TabBar label={t('tabsLabel')} items={items} variant="sub" />;
}
