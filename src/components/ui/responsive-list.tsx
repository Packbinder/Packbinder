import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Table } from './table';

// Listen mit zwei Fassungen derselben Zeilen: unter 1024 px Kacheln (`TileList`, `Tile`), darüber eine Tabelle (`TableCard`).

export function TileList({ className, ...props }: ComponentProps<'ul'>) {
  return <ul className={cn('grid gap-2 lg:hidden', className)} {...props} />;
}

export function Tile({ className, ...props }: ComponentProps<'li'>) {
  return <li className={cn('grid min-w-0 gap-2 border-b border-border/40 py-4', className)} {...props} />;
}

export function TableCard({ caption, children }: { caption: ReactNode; children: ReactNode }) {
  return (
    <div className="hidden lg:block">
      <Table>
        <caption className="sr-only">{caption}</caption>
        {children}
      </Table>
    </div>
  );
}
