import { ChevronLeft } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import { Link } from '@/i18n/navigation';
import { cn } from '@/lib/utils';

/** Verweis im Text mit Unterstrich: `underlined` als eigenständiger Verweis mit Fokusring, sonst Unterstrich beim Überfahren. */
export function TextLink({ underlined = false, className, ...props }: ComponentProps<typeof Link> & { underlined?: boolean }) {
  return <Link className={cn('font-normal text-foreground underline underline-offset-4 pointer-coarse:hit-area', underlined ? 'rounded-sm underline outline-none focus-visible:ring-[3px] focus-visible:ring-ring' : 'hover:underline', className)} {...props} />;
}

/** Verweis eine Ebene zurück über der Seitenüberschrift. */
export function BackLink({ href, children }: { href: ComponentProps<typeof Link>['href']; children: ReactNode }) {
  return (
    <Link href={href} className="mb-3 inline-flex items-center gap-1 rounded-md text-small text-muted-foreground outline-none pointer-coarse:hit-area hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring">
      <ChevronLeft aria-hidden className="size-4" />{children}
    </Link>
  );
}
