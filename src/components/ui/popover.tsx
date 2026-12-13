'use client';
import { Popover as P } from 'radix-ui';
import { useContext, type ComponentProps } from 'react';
import { cn } from '@/lib/utils';
import { PortalContainerContext } from './dialog';

// Popover auf Tokens (shadcn/ui-Muster): öffnet per Klick, Tippen, Enter oder Leertaste, Esc schließt und gibt den Fokus zurück.
export const Popover = P.Root;
export const PopoverTrigger = P.Trigger;

export function PopoverContent({ className, align = 'end', sideOffset = 6, ...props }: ComponentProps<typeof P.Content>) {
  const container = useContext(PortalContainerContext);
  return (
    <P.Portal container={container ?? undefined}>
      <P.Content align={align} sideOffset={sideOffset}
        className={cn('z-50 grid w-72 max-w-[calc(100vw-2rem)] gap-2 rounded-lg border border-border/50 bg-popover p-3 text-note text-popover-foreground shadow-xs outline-none', className)}
        {...props} />
    </P.Portal>
  );
}
