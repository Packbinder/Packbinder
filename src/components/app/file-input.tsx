'use client';
import { FileUp } from 'lucide-react';
import { useState } from 'react';

/** Dateiauswahl mit eigener, übersetzter Beschriftung statt des Browsertexts. */
export function FileInput({ id, accept, chooseLabel, emptyLabel, describedBy }: { id: string; accept: string; chooseLabel: string; emptyLabel: string; describedBy?: string }) {
  const [name, setName] = useState<string | null>(null);
  return (
    <div className="flex min-w-0 items-center gap-3 rounded-md border border-input bg-card p-1.5 pr-3 text-card-foreground shadow-xs focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/40">
      <input id={id} type="file" accept={accept} aria-describedby={describedBy} className="peer sr-only" onChange={e => setName(e.target.files?.[0]?.name ?? null)} />
      <label htmlFor={id} className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-2 rounded-sm bg-secondary px-3 text-small font-medium text-secondary-foreground">
        <FileUp aria-hidden className="size-4" />{chooseLabel}
      </label>
      <span className="truncate text-small text-muted-foreground" aria-live="polite">{name ?? emptyLabel}</span>
    </div>
  );
}
