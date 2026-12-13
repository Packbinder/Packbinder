import { cva, type VariantProps } from 'class-variance-authority';
import type { LucideIcon } from 'lucide-react';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

const noticeVariants = cva('rounded-lg px-3 py-2.5 text-small', {
  variants: {
    tone: {
      accent: 'bg-accent text-accent-foreground',
      secondary: 'bg-secondary text-secondary-foreground',
      dashed: 'border border-dashed border-border',
    },
  },
  defaultVariants: { tone: 'accent' },
});

/**
 * Hinweiszeile auf eigener Fläche. `srOnly` hält einen leeren Live-Bereich unsichtbar im Baum, damit Vorlesen die spätere Meldung ansagt;
 * `as="div"` für Inhalt aus mehreren Absätzen.
 */
export function Notice({ tone, icon: Icon, srOnly = false, as: Comp = 'p', className, children, ...props }: ComponentProps<'p'> & VariantProps<typeof noticeVariants> & { icon?: LucideIcon; srOnly?: boolean; as?: 'p' | 'div' }) {
  return (
    <Comp className={srOnly ? 'sr-only' : cn(noticeVariants({ tone }), Icon && 'flex items-start gap-2', className)} {...props}>
      {Icon && <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />}{children}
    </Comp>
  );
}
