import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ComponentProps } from 'react';
import { TableHead } from '@/components/ui/table';
import type { SortDir } from '@/core/catalog/repo/browse';
import { Link } from '@/i18n/navigation';
import { cn } from '@/lib/utils';

type Href = ComponentProps<typeof Link>['href'];
export type SortKey = 'number' | 'name' | 'value' | 'date' | 'set';
/** Ziel eines Spaltenkopfs: Adresse und Sortierung dahinter; `active`, wenn die Liste gerade nach dieser Spalte sortiert ist. */
export type SortHeadLink = { href: Href; sort: SortKey; dir: SortDir; active: SortDir | null };

const LABELS = {
  'number-asc': 'sortNumberAsc', 'number-desc': 'sortNumberDesc', 'name-asc': 'sortNameAsc', 'name-desc': 'sortNameDesc', 'value-desc': 'sortValueDesc',
  'value-asc': 'sortValueAsc', 'date-desc': 'sortDateDesc', 'date-asc': 'sortDateAsc', 'set-asc': 'sortSetAsc', 'set-desc': 'sortSetDesc',
} as const;
/** Text einer Sortierung mit Richtung („Wert: höchster zuerst“), für Sortierfeld und Spaltenköpfe (Spec TCG-27 §2). */
export function useSortLabel(): (sort: SortKey, dir: SortDir) => string {
  const t = useTranslations('catalog');
  return (sort, dir) => t(LABELS[`${sort}-${dir}`]);
}

/**
 * Sortierbarer Tabellenkopf (Spec TCG-27 §2): ohne `link` nur Text; mit `link` ein Verweis mit sprechendem Namen und Pfeil, die aktive
 * Spalte trägt `aria-sort`. Ohne JavaScript nutzbar, der Verweis führt auf Seite 1.
 */
export function SortHead({ label, link, className }: { label: string; link?: SortHeadLink; className?: string }) {
  const t = useTranslations('catalog'); const sortLabel = useSortLabel();
  if (!link) return <TableHead className={className}>{label}</TableHead>;
  const Icon = link.active === 'asc' ? ArrowUp : link.active === 'desc' ? ArrowDown : ArrowUpDown;
  return (
    <TableHead className={className} aria-sort={link.active === 'asc' ? 'ascending' : link.active === 'desc' ? 'descending' : undefined}>
      <Link href={link.href} prefetch={false} aria-label={t('sortHead', { column: label, option: sortLabel(link.sort, link.dir) })}
        className={cn('inline-flex items-center gap-1 rounded-sm outline-none pointer-coarse:hit-area hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring', link.active && 'text-foreground')}>
        {label}<Icon aria-hidden className={cn('size-3.5', !link.active && 'opacity-50')} />
      </Link>
    </TableHead>
  );
}
