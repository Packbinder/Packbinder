'use client';
import type { ComponentProps, CSSProperties, ReactNode } from 'react';
import { ResponsiveContainer } from 'recharts';
import { cn } from '@/lib/utils';

// shadcn/ui-Chart auf Tokens: Reihenfarben sind Theme-Variablen (`var(--chart-1)` …), nie feste Werte.
export type ChartConfig = Record<string, { label: ReactNode; color: `var(--${string})` }>;

export function ChartContainer({ config, className, children, ...props }: Omit<ComponentProps<'div'>, 'children'> & { config: ChartConfig; children: ComponentProps<typeof ResponsiveContainer>['children'] }) {
  const style = Object.fromEntries(Object.entries(config).map(([key, v]) => [`--color-${key}`, v.color])) as CSSProperties;
  return (
    <div
      data-slot="chart"
      style={style}
      className={cn(
        'flex aspect-video justify-center text-note [&_.recharts-cartesian-axis-tick_text]:fill-current [&_.recharts-cartesian-grid_line]:stroke-border/40 [&_.recharts-curve.recharts-tooltip-cursor]:stroke-border [&_.recharts-dot]:stroke-transparent [&_.recharts-layer]:outline-hidden [&_.recharts-surface]:outline-hidden',
        className,
      )}
      {...props}
    >
      <ResponsiveContainer>{children}</ResponsiveContainer>
    </div>
  );
}

export function ChartTooltipFrame({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('grid min-w-44 gap-1.5 rounded-lg border border-border/50 bg-popover px-3 py-2 text-note text-popover-foreground shadow-xs', className)} {...props} />;
}
