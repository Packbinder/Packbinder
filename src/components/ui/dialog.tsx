'use client';
import { Dialog as D } from 'radix-ui';
import { X } from 'lucide-react';
import { createContext, useContext, type ComponentProps, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

// Element, in das Dialoge gerendert werden; ein Theme-Bereich setzt es, damit der Dialog dessen Tokens erbt.
export const PortalContainerContext = createContext<HTMLElement | null>(null);

export const Dialog = D.Root;
export const DialogTrigger = D.Trigger;
export const DialogClose = D.Close;

export function DialogContent({ className, children, closeLabel, ...props }: ComponentProps<typeof D.Content> & { closeLabel: string }) {
  const container = useContext(PortalContainerContext);
  return (
    <D.Portal container={container ?? undefined}>
      <D.Overlay className="fixed inset-0 z-50 bg-foreground/50 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
      <D.Content
        className={cn('fixed left-[var(--safe-area-left)] right-[var(--safe-area-right)] bottom-[var(--safe-area-bottom)] z-50 grid max-h-[calc(90dvh-var(--safe-area-top)-var(--safe-area-bottom))] grid-rows-1 overflow-hidden rounded-t-xl border border-border/50 bg-popover text-popover-foreground shadow-xs outline-none sm:inset-auto sm:left-1/2 sm:top-1/2 sm:w-full sm:max-w-md sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-xl', className)}
        {...props}
      >
        {/* Nur der Inhalt scrollt; das X liegt daneben und bleibt so im Bild. */}
        {/* Beim Tab-Umlauf setzt Radix den Fokus ohne Scrollen; darum holt der Bereich das fokussierte Element selbst ins Bild. Nur bei Tastaturfokus: Scrollt ein Mausklick, läuft der Knopf unter dem Zeiger weg und der Klick geht ins Leere. */}
        <div className="grid gap-4 overflow-y-auto p-6 [&_:focus]:scroll-my-6" onFocusCapture={event => { if (event.target.matches(':focus-visible')) event.target.scrollIntoView({ block: 'nearest' }); }}>{children}</div>
        <D.Close className="absolute right-4 top-4 rounded-sm bg-popover opacity-70 transition-opacity hover:opacity-100 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring pointer-coarse:right-2 pointer-coarse:top-2 pointer-coarse:grid pointer-coarse:size-[44px] pointer-coarse:place-items-center">
          <X aria-hidden className="size-5" />
          <span className="sr-only">{closeLabel}</span>
        </D.Close>
      </D.Content>
    </D.Portal>
  );
}
/** Kopf eines Dialogs aus Titel und Einleitung. */
export function DialogHeading({ title, body }: { title: ReactNode; body?: ReactNode }) {
  return (
    <DialogHeader>
      <DialogTitle>{title}</DialogTitle>
      {body && <DialogDescription>{body}</DialogDescription>}
    </DialogHeader>
  );
}
export function DialogHeader({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('flex flex-col gap-2 pr-8', className)} {...props} />;
}
export function DialogFooter({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('flex flex-col-reverse gap-2 sm:flex-row sm:justify-end', className)} {...props} />;
}
export function DialogTitle({ className, ...props }: ComponentProps<typeof D.Title>) {
  return <D.Title className={cn('text-section font-semibold leading-tight', className)} {...props} />;
}
export function DialogDescription({ className, ...props }: ComponentProps<typeof D.Description>) {
  return <D.Description className={cn('text-small text-muted-foreground', className)} {...props} />;
}
