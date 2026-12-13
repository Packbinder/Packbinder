import { cva, type VariantProps } from 'class-variance-authority';
import type { ComponentPropsWithRef, ElementType } from 'react';
import { cn } from '@/lib/utils';

const cardVariants = cva('p-5 bg-card text-card-foreground [&_.text-muted-foreground]:text-card-foreground [&_.text-foreground]:text-card-foreground', {
  variants: {
    variant: {
      plain: 'rounded-xl shadow-xs',
      outlined: 'rounded-xl border border-border/40 shadow-xs',
      row: 'px-0 py-4 border-b border-border/40 bg-background text-foreground [&_.text-muted-foreground]:text-muted-foreground [&_.text-foreground]:text-foreground',
    },
  },
  defaultVariants: { variant: 'plain' },
});

/** Fläche auf dem Grund (DESIGN.md: Karten): `as` wählt das Element (`li`, `section`, `form`, ein Link), `className` Innenabstand und Anordnung. */
export function Card<T extends ElementType = 'div'>({ as, variant, className, ...props }: { as?: T; className?: string } & VariantProps<typeof cardVariants> & Omit<ComponentPropsWithRef<T>, 'as' | 'variant' | 'className'>) {
  const Comp: ElementType = as ?? 'div';
  return <Comp data-slot="card" className={cn(cardVariants({ variant }), className)} {...props} />;
}
