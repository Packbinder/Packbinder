import type { LucideIcon } from 'lucide-react';
import { Lightbulb, Plus, Settings } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ComponentProps, ReactNode } from 'react';
import { Link } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { PrivacyToggle } from './privacy-toggle';
import { BrandMark } from './brand';

type Href = ComponentProps<typeof Link>['href'];
/** Ein Menüpunkt; `badge` ist eine Zahl offener Arbeit (nur Prüfen), `badgeLabel` ihr Text für Screenreader. */
export type NavItem = { key: string; href: Href; label: string; icon: LucideIcon; active: boolean; primary?: boolean; badge?: number; badgeLabel?: string };

const badgeText = (n: number) => (n > 99 ? '99+' : String(n));

/** Link auf die Ideen in der Fußzeile (Spec Umzug §4, Plan I2); der Server übermittelt ihn nur bei eingeschaltetem Schalter. */
function IdeaFooterLink() {
  const t = useTranslations('ideas');
  return (
    <Link href="/ideas" className="inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-small text-muted-foreground outline-none underline-offset-4 pointer-coarse:hit-area hover:text-foreground hover:underline focus-visible:ring-[3px] focus-visible:ring-ring">
      <Lightbulb aria-hidden className="size-4" />{t('footerLink')}
    </Link>
  );
}

/** Reihenfolge in der oberen Leiste (Entscheid Oliver 08.11.2026): die Hinzufügen-Kachel (primary) zuletzt; die Handy-Leiste bleibt bei der Reihenfolge der Liste. */
const desktopNav = (items: NavItem[]) => [...items.filter(item => !item.primary), ...items.filter(item => item.primary)];

/**
 * Rahmen des angemeldeten Bereichs (Spec §8.1, Entscheid Oliver 23.10.2026): höchstens fünf Menüpunkte, am Handy unten als
 * Leiste mit dem Plus für Eintragen in der Mitte, ab 768 px als obere Leiste mit Logo links, daneben die Punkte mit Hinzufügen
 * zuletzt und rechts Suche und Zahnrad für die Einstellungen. Die obere Leiste nutzt
 * die Tokens `sidebar-*`, damit Themes mit dunkler Leiste (album) weiter tragen.
 */
export function AppShell({ nav, homeHref, settings, search, ideas, privacy = false, children }: {
  nav: NavItem[]; homeHref: Href; settings: { href: Href; active: boolean }; privacy?: boolean; search?: { bar: ReactNode; header: ReactNode }; ideas?: ReactNode; children: ReactNode;
}) {
  const t = useTranslations('nav');
  // Handy-Leiste (Entscheid Oliver 23.10.2026): das Plus steht immer in der Mitte, links und rechts teilen sich je eine Hälfte.
  const primaryAt = nav.findIndex(item => item.primary);
  const left = primaryAt < 0 ? nav.length : primaryAt; const right = primaryAt < 0 ? 0 : nav.length - primaryAt - 1;
  const gear = (surface: 'bar' | 'page') => (
    <Link href={settings.href} aria-label={t('settings')} title={t('settings')} aria-current={settings.active ? 'page' : undefined}
      className={cn('grid size-10 shrink-0 place-items-center rounded-md outline-none transition-colors pointer-coarse:size-[44px] focus-visible:ring-[3px]',
        surface === 'bar'
          ? cn('focus-visible:ring-sidebar-ring', settings.active ? 'bg-sidebar-accent text-sidebar-accent-foreground' : 'hover:bg-sidebar-accent/60')
          : cn('focus-visible:ring-ring', settings.active ? 'bg-accent text-accent-foreground' : 'text-muted-foreground hover:text-foreground'))}>
      <Settings aria-hidden className="size-5" />
    </Link>
  );
  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main" className="sr-only z-50 rounded-md bg-primary px-3 py-2 text-primary-foreground focus:not-sr-only focus:fixed focus:left-3 focus:top-3">{t('skip')}</a>
      <header className="sticky top-[var(--safe-area-top)] z-30 hidden border-b border-sidebar-border/40 bg-sidebar text-sidebar-foreground md:block">
        <div className="mx-auto flex h-16 w-full max-w-5xl items-center gap-3 px-8">
          <Link href={homeHref} aria-label={t('home')} className="flex shrink-0 items-center rounded-md px-1 py-1.5 outline-none focus-visible:ring-[3px] focus-visible:ring-sidebar-ring">
            <BrandMark surface="sidebar" wordmarkClassName="max-lg:hidden" />
          </Link>
          {/* Das Menü behält seine Breite; das Suchfeld gibt Platz ab, statt Menüpunkte wie „Prüfen“ zu überdecken (#25). */}
          <nav aria-label={t('label')} className="shrink-0">
            <ul className="flex items-center gap-0">
              {desktopNav(nav).map(item => (
                <li key={item.key}>
                  <Link href={item.href} aria-current={item.active ? 'page' : undefined}
                    className={cn(
                      'flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-2 pointer-coarse:min-h-[44px] max-lg:px-2 text-small font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-sidebar-ring',
                      item.primary ? 'bg-sidebar-primary text-sidebar-primary-foreground hover:bg-sidebar-primary/90'
                        : item.active ? 'bg-sidebar-accent text-sidebar-accent-foreground' : 'hover:bg-sidebar-accent/60',
                    )}>
                    <item.icon aria-hidden className={cn('size-4.5', !item.primary && 'max-lg:hidden')} />
                    {item.label}
                    {!!item.badge && (
                      <span className={cn('rounded-full px-1.5 text-note leading-5 tabular-nums', item.active ? 'bg-sidebar-primary text-sidebar-primary-foreground' : 'bg-sidebar-accent text-sidebar-accent-foreground')}>
                        <span aria-hidden>{badgeText(item.badge)}</span><span className="sr-only">{item.badgeLabel}</span>
                      </span>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          <div className="ml-auto flex min-w-0 items-center gap-2">{search?.bar}<PrivacyToggle initial={privacy} surface="bar" />{gear('bar')}</div>
        </div>
      </header>
      <header className="sticky top-[var(--safe-area-top)] z-30 flex items-center justify-between gap-2 border-b border-border/40 bg-background/95 px-4 py-2 backdrop-blur short:static md:hidden">
        <Link href={homeHref} aria-label={t('home')} className="rounded-md outline-none pointer-coarse:hit-area focus-visible:ring-[3px] focus-visible:ring-ring"><BrandMark /></Link>
        <div className="flex items-center gap-0">{search?.header}<PrivacyToggle initial={privacy} surface="page" />{gear('page')}</div>
      </header>
      <main id="main" className="mx-auto w-full max-w-5xl flex-1 px-4 pb-6 pt-5 md:px-8 md:pt-8">{children}</main>
      <footer className="mx-auto flex w-full max-w-5xl justify-center px-4 pb-[calc(20*var(--spacing)+var(--safe-area-bottom))] short:pb-[calc(14*var(--spacing)+var(--safe-area-bottom))] md:pb-8">{ideas && <IdeaFooterLink />}</footer>
      <nav aria-label={t('label')} className="fixed inset-x-0 bottom-0 z-40 border-t border-border/40 bg-background/95 pb-[var(--safe-area-bottom)] pl-[var(--safe-area-left)] pr-[var(--safe-area-right)] backdrop-blur md:hidden">
        <ul className="flex">
          {nav.map((item, index) => item.primary ? (
            <li key={item.key} className="grid w-20 shrink-0 place-items-center">
              <Link href={item.href} aria-label={item.label} aria-current={item.active ? 'page' : undefined}
                className="grid size-12 pointer-coarse:size-[48px] short:size-[44px] pointer-coarse:short:size-[44px] place-items-center rounded-full bg-primary text-primary-foreground shadow-xs outline-none transition-colors hover:bg-primary/90 focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background">
                <Plus aria-hidden className="size-6" />
              </Link>
            </li>
          ) : (
            <li key={item.key} style={{ width: `calc((50% - 2.5rem) / ${index < primaryAt || primaryAt < 0 ? Math.max(left, 1) : Math.max(right, 1)})` }}>
              <Link
                href={item.href}
                aria-current={item.active ? 'page' : undefined}
                className={cn(
                  'flex min-h-16 short:min-h-[44px] flex-col items-center justify-center gap-1 px-0.5 text-note font-medium tracking-tight outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring',
                  item.active ? 'text-primary' : 'text-muted-foreground',
                )}
              >
                <span className={cn('relative grid size-7 place-items-center rounded-full', item.active && 'bg-accent text-accent-foreground')}>
                  <item.icon aria-hidden className="size-5" />
                  {!!item.badge && (
                    <span aria-hidden className="absolute -right-2 -top-1 min-w-4 rounded-full bg-primary px-1 text-center text-note leading-4 text-primary-foreground tabular-nums">
                      {badgeText(item.badge)}
                    </span>
                  )}
                </span>
                <span className="max-w-full truncate short:sr-only">{item.label}</span>
                {!!item.badge && <span className="sr-only">{item.badgeLabel}</span>}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
