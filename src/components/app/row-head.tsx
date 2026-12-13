import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** Kopf einer Listenzeile: Name und Angaben links, Marken (`children`) rechts. */
export function RowHead({ title, detail, truncate = false, tall = false, children }: { title: ReactNode; detail?: ReactNode; truncate?: boolean; tall?: boolean; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className={cn('grid min-w-0', tall ? 'gap-1' : 'gap-0.5')}>
        <p className={cn('font-semibold', truncate && 'truncate')}>{title}</p>
        {detail && <p className="text-small text-muted-foreground">{detail}</p>}
      </div>
      {children}
    </div>
  );
}
