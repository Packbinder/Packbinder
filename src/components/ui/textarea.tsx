import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';
import { fieldClass } from './input';

/** `compact`: wenige Zeilen, etwa eine Notiz im Dialog. */
export function Textarea({ className, compact = false, ...props }: ComponentProps<'textarea'> & { compact?: boolean }) {
  return <textarea data-slot="textarea" className={cn(fieldClass, compact ? 'h-auto py-2' : 'h-auto min-h-32 py-2.5 leading-relaxed', className)} {...props} />;
}
