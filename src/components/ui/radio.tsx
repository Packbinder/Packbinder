import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/utils';

type RadioProps = Omit<ComponentProps<'input'>, 'type' | 'className' | 'children'>;

/** Radio nur für Tastatur und Vorlesen; das sichtbare Element daneben zeigt den Zustand über `peer-*` oder `has-*`. */
export function HiddenRadio(props: RadioProps) {
  return <input type="radio" className="peer sr-only" {...props} />;
}

/** Radio als Knopf für wenige, kurze Werte. */
export function RadioPill({ children, ...props }: RadioProps & { children: ReactNode }) {
  return (
    <label className="relative">
      <HiddenRadio {...props} />
      <span className="inline-flex h-10 cursor-pointer pointer-coarse:h-[44px] items-center rounded-md border border-input bg-card px-3.5 text-small font-medium text-card-foreground transition-colors peer-checked:border-primary peer-checked:bg-primary peer-checked:text-primary-foreground peer-focus-visible:ring-[3px] peer-focus-visible:ring-ring">{children}</span>
    </label>
  );
}

/** Radio als Karte für Werte mit Erklärung; `className` ordnet den Inhalt an. */
export function RadioCard({ className, children, ...props }: RadioProps & { className?: string; children: ReactNode }) {
  return (
    <label className="relative">
      <HiddenRadio {...props} />
      <span className={cn('cursor-pointer rounded-lg border border-input bg-card p-5 text-card-foreground [&_.text-muted-foreground]:text-card-foreground [&_.text-foreground]:text-card-foreground peer-checked:border-primary peer-checked:ring-1 peer-checked:ring-primary peer-focus-visible:ring-[3px] peer-focus-visible:ring-ring', className)}>{children}</span>
    </label>
  );
}

/** Sichtbares Häkchenfeld oder Radio in Akzentfarbe. */
export function CheckInput({ className, type = 'checkbox', ...props }: Omit<ComponentProps<'input'>, 'type'> & { type?: 'checkbox' | 'radio' }) {
  return <input type={type} className={cn('size-4 accent-primary disabled:opacity-50', className)} {...props} />;
}
