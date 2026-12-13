import { CircleCheck } from 'lucide-react';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

/**
 * Kurze Erfolgsmeldung mit Haken, ohne eigene Fläche: `inline` neben einem Knopf („Gespeichert“), `block` als eigene Zeile.
 * `announce={false}`, wenn schon ein umgebendes Element die Meldung ansagt.
 */
export function StatusNote({ layout = 'inline', announce = true, className, children, ...props }: Omit<ComponentProps<'p'>, 'role'> & { layout?: 'inline' | 'block'; announce?: boolean }) {
  return (
    <p role={announce ? 'status' : undefined} className={cn('flex text-small', layout === 'inline' ? 'items-center gap-1.5 text-muted-foreground' : 'items-start gap-2', className)} {...props}>
      <CircleCheck aria-hidden className={cn('size-4 shrink-0 text-primary', layout === 'block' && 'mt-0.5')} />{children}
    </p>
  );
}
