import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** Aufklapper mit eigener Beschriftung, ohne JavaScript nutzbar (Verlauf am Posten, Tabelle zum Graphen). `openFromMd`: nur unter 768 px eingeklappt (Filter). */
export function Disclosure({ summary, className, open, openFromMd = false, children }: { summary: ReactNode; className?: string; open?: boolean; openFromMd?: boolean; children: ReactNode }) {
  return (
    <details open={open} className={cn('group rounded-md text-small', openFromMd && 'open-from-md', className)}>
      <summary className="cursor-pointer rounded-md py-1 font-normal text-foreground outline-none pointer-coarse:hit-area focus-visible:ring-[3px] focus-visible:ring-ring">{summary}</summary>
      {children}
    </details>
  );
}
