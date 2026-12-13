'use client';
import { BookOpen, ClipboardCheck, House, Library, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { usePathname } from '@/i18n/navigation';
import { AppShell, type NavItem } from './app-shell';
import { HeaderSearch } from './header-search';

/**
 * Die Menüpunkte an einer Stelle (Spec §8.1, Entscheid Oliver 23.10.2026): Übersicht, Bestand, Hinzufügen, Katalog, Prüfen;
 * Handy- und obere Leiste passen sich an (höchstens fünf).
 * Prüfen erscheint nur, wenn das Konto mitprüfen darf und in seinen Spielen etwas offen ist (`review`).
 */
const ITEMS = [
  { key: 'overview', href: '/', icon: House },
  { key: 'collection', href: '/collection', icon: Library },
  { key: 'add', href: '/add', icon: Plus, primary: true },
  { key: 'catalog', href: '/catalog', icon: BookOpen },
  { key: 'review', href: '/review', icon: ClipboardCheck, when: 'review' },
] as const;

const isAt = (pathname: string, href: string) => (href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`));

/** Rahmen des angemeldeten Bereichs; der aktive Punkt folgt dem internen Pfad. Einstellungen sind das Zahnrad oben rechts. */
export function MainShell({ review, ideas, privacy, children }: { review: number; ideas: boolean; privacy: boolean; children: ReactNode }) {
  const t = useTranslations('nav');
  const pathname = usePathname();
  const nav: NavItem[] = ITEMS.filter(item => !('when' in item) || review > 0).map(item => ({
    key: item.key, href: item.href, label: t(item.key), icon: item.icon, primary: 'primary' in item, active: isAt(pathname, item.href),
    ...(item.key === 'review' ? { badge: review, badgeLabel: t('reviewOpen', { count: review }) } : {}),
  }));
  return <AppShell privacy={privacy} nav={nav} homeHref="/" settings={{ href: '/settings/account', active: isAt(pathname, '/settings') }} ideas={ideas}
    search={{ bar: <HeaderSearch variant="bar" />, header: <HeaderSearch variant="header" /> }}>{children}</AppShell>;
}
