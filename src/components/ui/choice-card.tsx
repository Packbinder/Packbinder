import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

/** Wählbare Karte als Knopf (`aria-pressed`), etwa ein Suchtreffer. */
export function ChoiceCard({ chosen, className, ...props }: ComponentProps<'button'> & { chosen: boolean }) {
  return (
    <button type="button" aria-pressed={chosen}
      className={cn('flex w-full items-center gap-3 rounded-xl border bg-card p-5 text-left text-card-foreground [&_.text-muted-foreground]:text-card-foreground [&_.text-foreground]:text-card-foreground shadow-xs outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring',
        chosen ? 'border-primary ring-1 ring-primary' : 'border-border/40 hover:border-border', className)} {...props} />
  );
}
