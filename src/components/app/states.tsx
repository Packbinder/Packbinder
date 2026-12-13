import type { LucideIcon } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

/** Leerer Zustand: sagt, was fehlt, und bietet den nächsten Schritt an. */
export function EmptyState({ title, body, action, className }: { icon?: LucideIcon; title: ReactNode; body?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn('grid justify-items-start gap-3 py-8', className)}>
      <h2 className="text-body">{title}</h2>
      {body && <p className="max-w-prose text-body text-muted-foreground">{body}</p>}
      {action && <div className="mt-2 flex flex-wrap justify-start gap-2">{action}</div>}
    </div>
  );
}

/** Knapper leerer Zustand ohne nächsten Schritt: nur ein Satz ohne eigene Fläche. */
export function EmptyNote({ children }: { children: ReactNode }) {
  return <p className="py-4 text-body text-muted-foreground">{children}</p>;
}

/** Platzhalter, solange ein Formular auf Werte aus dem Browser wartet. */
export function LoadingNote() {
  const t = useTranslations('common');
  return <p role="status" className="text-small text-muted-foreground">{t('loading')}</p>;
}

export function ErrorState({ title, body, action }: { title: ReactNode; body?: ReactNode; action?: ReactNode }) {
  return (
    <Alert variant="destructive" className="grid gap-3">
      <h2 className="col-start-2 text-section">{title}</h2>
      {body && <p className="col-start-2 max-w-prose text-body">{body}</p>}
      <div className="col-start-2">{action}</div>
    </Alert>
  );
}

/** `label`: sichtbarer Text statt des allgemeinen „Lädt…“ nur für Screenreader. */
export function ListSkeleton({ rows = 6, label }: { rows?: number; label?: string }) {
  const t = useTranslations('common');
  return (
    <div role="status" aria-busy="true" aria-live="polite" className="grid gap-2">
      {label ? <span className="text-small text-muted-foreground">{label}</span> : <span className="sr-only">{t('loading')}</span>}
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3 border-b border-border/40 py-3">
          <Skeleton className="h-10 w-8" />
          <div className="grid flex-1 gap-2"><Skeleton className="h-3.5 w-2/5" /><Skeleton className="h-3 w-3/5" /></div>
          <Skeleton className="h-4 w-16" />
        </div>
      ))}
    </div>
  );
}
