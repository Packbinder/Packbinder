import type { ComponentProps, ReactNode } from 'react';
import { Link } from '@/i18n/navigation';
import { cn } from '@/lib/utils';

type Item = { key: string; href: ComponentProps<typeof Link>['href']; on: boolean; label: ReactNode };

/** Navigation als Segmente (Unter-Reiter, Umschalter als Verweise): eigene Adresse je Segment, ohne JavaScript nutzbar. */
export function SegmentNav({ label, items, current = 'page', className, itemClassName }: { label: string; items: Item[]; current?: 'page' | 'true'; className?: string; itemClassName?: string }) {
  return (
    <nav aria-label={label} className={cn('flex rounded-lg bg-muted p-1', className)}>
      {items.map(item => (
        <Link key={item.key} href={item.href} aria-current={item.on ? current : undefined}
          className={cn('flex flex-1 items-center justify-center gap-2 rounded-[calc(var(--radius)*0.7)] px-3 py-2.5 pointer-coarse:min-h-[44px] text-small font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-ring',
            item.on ? 'bg-card text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground', itemClassName)}>{item.label}</Link>
      ))}
    </nav>
  );
}
