import { ChevronRight } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import { Card } from '@/components/ui/card';
import { Link } from '@/i18n/navigation';
import { cn } from '@/lib/utils';

type Href = ComponentProps<typeof Link>['href'];

/** Zeile mit genau einem Ziel: `lift` und `tint` wählen die zurückhaltende Hover-Fläche. */
export function LinkTile({ href, prefetch, hover = 'lift', className, children }: { href: Href; prefetch?: ComponentProps<typeof Link>['prefetch']; hover?: 'lift' | 'tint'; className?: string; children: ReactNode }) {
  return (
    <Card as={Link} href={href} prefetch={prefetch} variant="row" className={cn('group outline-none focus-visible:ring-[3px] focus-visible:ring-ring', hover === 'lift' ? 'hover:bg-muted' : 'hover:bg-accent/40', className)}>
      {children}
    </Card>
  );
}

/** Pfeil am Rand einer Link-Zeile; rückt beim Überfahren (`group`) ein Stück. */
export function TileArrow() {
  return <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />;
}
