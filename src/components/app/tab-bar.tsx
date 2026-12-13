'use client';
import { useEffect, useRef, type ComponentProps } from 'react';
import { Link, usePathname } from '@/i18n/navigation';
import { cn } from '@/lib/utils';

export type TabItem = { key: string; href: Extract<ComponentProps<typeof Link>['href'], string>; label: string };

/** Aktiver Tab: der mit dem längsten passenden Pfad, damit `/settings/admin/accounts` nicht „Instanz“ (`/settings/admin`) markiert. */
function activeKey(pathname: string, items: TabItem[]): string | undefined {
  return items.filter(item => pathname === item.href || pathname.startsWith(`${item.href}/`)).sort((a, b) => b.href.length - a.href.length)[0]?.key;
}

/**
 * Tabs als Navigation mit eigener Adresse je Tab (Entscheid Oliver 23.10.2026): Links mit `aria-current`, per Tab-Taste und
 * Enter bedienbar, sichtbarer Fokus. Am Handy waagerecht wischbar; der aktive Tab wird ins Bild gescrollt.
 * `main` ist die Leiste der Einstellungen (Unterstrich), `sub` die Unter-Tabs der Verwaltung (Segmente wie unter Eintragen).
 */
export function TabBar({ label, items, variant }: { label: string; items: TabItem[]; variant: 'main' | 'sub' }) {
  const pathname = usePathname();
  const active = activeKey(pathname, items);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = scroller.current; const tab = box?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!box || !tab) return;
    const outer = box.getBoundingClientRect(); const inner = tab.getBoundingClientRect();
    if (inner.left < outer.left) box.scrollLeft -= outer.left - inner.left + 16;
    else if (inner.right > outer.right) box.scrollLeft += inner.right - outer.right + 16;
  }, [active]);
  return (
    <nav aria-label={label} className={variant === 'main' ? 'mb-6' : 'mb-2'}>
      <div ref={scroller} className={cn('overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden', variant === 'main' && '-mx-4 border-b border-border/60 px-4 md:mx-0 md:px-0')}>
        <ul className={cn('flex w-max', variant === 'main' ? 'gap-1' : 'rounded-lg bg-muted p-1')}>
          {items.map(item => {
            const on = item.key === active;
            return (
              <li key={item.key}>
                <Link href={item.href} aria-current={on ? 'page' : undefined}
                  className={cn('relative inline-flex items-center whitespace-nowrap text-small font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring',
                    variant === 'main'
                      ? cn('h-11 pointer-coarse:h-[44px] rounded-t-md px-3 after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full', on ? 'text-foreground after:bg-primary' : 'text-muted-foreground hover:text-foreground')
                      : cn('h-9 pointer-coarse:h-[44px] rounded-[calc(var(--radius)*0.7)] px-3', on ? 'bg-card text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'))}>
                  {item.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </nav>
  );
}
