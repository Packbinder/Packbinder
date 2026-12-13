import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

export const fieldClass = 'h-11 pointer-coarse:h-[44px] w-full min-w-0 rounded-md border border-input bg-background px-3 text-body text-card-foreground shadow-xs outline-none transition-shadow placeholder:text-muted-foreground placeholder:font-normal focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/30';

export function Input({ className, type, ...props }: ComponentProps<'input'>) {
  return <input type={type} data-slot="input" className={cn(fieldClass, className)} {...props} />;
}
