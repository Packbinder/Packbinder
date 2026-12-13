import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/utils';

export function Table({ className, ...props }: ComponentProps<'table'>) {
  return <div className="relative w-full overflow-x-auto"><table data-slot="table" className={cn('w-full caption-bottom text-small', className)} {...props} /></div>;
}
export function TableHeader({ className, ...props }: ComponentProps<'thead'>) {
  return <thead className={cn('[&_tr]:border-b', className)} {...props} />;
}
export function TableBody({ className, ...props }: ComponentProps<'tbody'>) {
  return <tbody className={cn('[&_tr:last-child]:border-0', className)} {...props} />;
}
export function TableRow({ className, ...props }: ComponentProps<'tr'>) {
  return <tr className={cn('border-b border-border/40 transition-colors hover:bg-muted/60', className)} {...props} />;
}
export function TableHead({ className, ...props }: ComponentProps<'th'>) {
  return <th className={cn('h-10 whitespace-nowrap px-2.5 text-left align-middle text-small font-normal text-muted-foreground', className)} {...props} />;
}
export function TableCell({ className, ...props }: ComponentProps<'td'>) {
  return <td className={cn('whitespace-nowrap px-2.5 py-2.5 align-middle', className)} {...props} />;
}
/** Zeile über alle Spalten, etwa ein Verlauf: ihr Inhalt macht weder die Spalten noch die Tabelle breiter. */
export function TableDetailRow({ colSpan, children }: { colSpan: number; children: ReactNode }) {
  return (
    <TableRow className="hover:bg-transparent">
      <TableCell colSpan={colSpan} className="whitespace-normal py-0"><div className="w-0 min-w-full">{children}</div></TableCell>
    </TableRow>
  );
}
export function TableCaption({ className, ...props }: ComponentProps<'caption'>) {
  return <caption className={cn('mt-3 text-small text-muted-foreground', className)} {...props} />;
}
