'use client';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** Die Zahl bleibt einzeilig; passt die Hauptstufe nicht, verwendet sie die Titelstufe. */
export function FigureAmount({ children, compact = false }: { children: ReactNode; compact?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const amount = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const outer = box.current; const inner = amount.current;
    if (!outer || !inner) return;
    const fit = () => {
      inner.dataset.fit = 'figure';
      // clientWidth rundet auf ganze Pixel ab und verkleinert sonst auch passende Beträge.
      if (inner.getBoundingClientRect().width > outer.getBoundingClientRect().width + 0.5) inner.dataset.fit = 'title';
    };
    const observer = new ResizeObserver(fit);
    observer.observe(outer);
    window.addEventListener('resize', fit);
    fit();
    let active = true;
    void document.fonts.ready.then(() => { if (active) fit(); });
    return () => { active = false; observer.disconnect(); window.removeEventListener('resize', fit); };
  }, [children, compact]);
  return <div ref={box} className="min-w-0 max-w-full"><span ref={amount} data-figure="" className={cn('inline-block whitespace-nowrap data-[fit=title]:text-title', compact ? 'text-section md:text-figure' : 'text-figure')}>{children}</span></div>;
}
