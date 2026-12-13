import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** `quiet`: Seiten, deren Hauptsache eine Zahl ist, tragen den Namen nur als kleine Kennung darüber (Richtung, Regel 1). */
export function PageHeader({ title, description, actions, quiet = false }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; quiet?: boolean }) {
  return (
    <div className={cn('flex flex-wrap items-end justify-between gap-3', quiet ? 'mb-4' : 'mb-6')}>
      <div className="grid min-w-0 break-words gap-1">
        <h1 className={quiet ? 'text-small font-semibold' : 'text-title'}>{title}</h1>
        {description && <div className="max-w-prose text-small text-muted-foreground">{description}</div>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

/** Abschnitt mit Überschrift; `flush` ohne Abstand nach oben, wenn die Umgebung ihn schon setzt. */
export function Section({ title, description, children, actions, id, flush = false }: { title: ReactNode; description?: ReactNode; children: ReactNode; actions?: ReactNode; id?: string; flush?: boolean }) {
  return (
    <section aria-labelledby={id} className={cn('grid grid-cols-1 gap-3', !flush && 'mt-10 sm:mt-14')}>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="grid gap-0.5">
          <h2 id={id} className="text-section">{title}</h2>
          {description && <p className="max-w-prose text-small text-muted-foreground">{description}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}
