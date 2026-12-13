import type { AddonPage, AddonPageBlock } from '@/core/addons/public';
import { Card } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Section } from './page-header';

// Kern-Bausteine für das Ansichtsmodell einer Addon-Seite (Plan M5 C3). Jeder Wert ist Text, nie HTML.

function Block({ block }: { block: AddonPageBlock }) {
  if (block.type === 'text') return <p className="max-w-prose whitespace-pre-line break-words leading-relaxed">{block.text}</p>;
  if (block.type === 'stats') {
    return (
      <dl className="grid gap-0 border-t border-border/40">
        {block.items.map((item, i) => (
          <Card variant="row" key={i} className="flex items-baseline justify-between gap-4 py-4">
            <dt className="text-small text-muted-foreground">{item.label}</dt>
            <dd className="text-body font-semibold tabular-nums">{item.value}</dd>
          </Card>
        ))}
      </dl>
    );
  }
  return (
    <div className="overflow-x-auto" tabIndex={0}>
      <Table>
        <TableHeader><TableRow>{block.columns.map((c, i) => <TableHead key={i}>{c}</TableHead>)}</TableRow></TableHeader>
        <TableBody>
          {block.rows.map((row, r) => <TableRow key={r}>{row.map((cell, c) => <TableCell key={c} className={typeof cell === 'number' ? 'text-right tabular-nums' : undefined}>{cell}</TableCell>)}</TableRow>)}
        </TableBody>
      </Table>
    </div>
  );
}

export function AddonPageView({ page }: { page: AddonPage }) {
  return (
    // Unter dem Tab „Addons“ der Einstellungen: deren Überschrift ist h1, der Titel des Addons h2.
    <Section id="addon" title={page.title}>
      <div className="grid gap-4">{page.blocks.map((block, i) => <Block key={i} block={block} />)}</div>
    </Section>
  );
}
