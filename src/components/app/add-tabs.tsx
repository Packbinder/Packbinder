import { useTranslations } from 'next-intl';
import { SegmentNav } from './segment-nav';

type Tab = 'card' | 'sealed';
const PATHS = { card: '/add', sealed: '/add/sealed' } as const;
const TABS: Tab[] = ['card', 'sealed'];

/** Reiter unter „Eintragen“: Karte und Produkt, je eine Adresse. Prüfen ist seit dem Entscheid Oliver 23.10.2026 ein Menüpunkt. */
export function AddTabs({ active }: { active: Tab }) {
  const t = useTranslations('add');
  const items = TABS.map(tab => ({ key: tab, href: PATHS[tab], on: tab === active, label: t(tab) }));
  return <SegmentNav label={t('kindLabel')} items={items} className="mb-5 md:max-w-md" />;
}
