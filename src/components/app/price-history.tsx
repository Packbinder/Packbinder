'use client';
import { useFormatter, useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';
import type { ItemPriceHistory } from '@/core/pricing/visibility';
import { dayIndex, historyModel, nextDay, type HistoryMark, type HistoryStep } from './price-history-points';

/** Verlaufsdaten eines Objekts: `itemPriceHistory` (Sichtbarkeit entscheidet der Kern), Schlüssel je Variante wie dort. */
export type PriceHistoryData = Pick<ItemPriceHistory, 'series'> | null;

const VIEW = { width: 320, height: 96, padX: 6, padY: 8 };

/**
 * Preisverlauf eines Objekts (Plan T2.5): Kalender-Achse, Stufenlinie aus dem Rohwert nur an Tagen mit erfolgreichem Abruf
 * (Spec §4.4 Schritt 3, Lücken bleiben offen, die Linie endet am letzten erfolgreichen Tag), gehaltene Tage als Marke auf dem
 * Rohwert mit dem gezählten Durchschnitt (Spec §5, ohne Gedächtnis), auch als Text außerhalb des Bildes. Farben nur über Tokens; daneben die Tabelle derselben Werte.
 */
export function PriceHistory({ data, className, name, table = false }: { data: PriceHistoryData; className?: string; name: string; table?: boolean }) {
  // Je Währung ein eigener Verlauf mit eigener Achse, nie gemischt (Plan Preise T4.7a).
  const currencies = [...new Set((data?.series ?? []).map(s => s.currency))];
  if (currencies.length <= 1) return <HistoryBlock series={data?.series ?? []} currency={currencies[0] ?? 'EUR'} className={className} name={name} table={table} />;
  return (
    <div className={cn('grid gap-2', className)}>
      {currencies.map(currency => <HistoryBlock key={currency} series={data!.series.filter(s => s.currency === currency)} currency={currency} named name={name} table={table} />)}
    </div>
  );
}

function HistoryBlock({ series, currency, named = false, className, name, table: tableProp }: { series: NonNullable<PriceHistoryData>['series']; currency: string; named?: boolean; className?: string; name: string; table: boolean }) {
  const t = useTranslations('collection');
  const tv = useTranslations('value');
  const format = useFormatter();
  const uid = useId();
  const [table, setTable] = useState(tableProp);
  const model = historyModel(series);
  const money = (minor: number) => format.number(minor / 100, { style: 'currency', currency });
  const date = (day: string) => format.dateTime(new Date(`${day}T12:00:00Z`), { dateStyle: 'medium' });
  if (!model) return null;

  const min = Math.min(...model.values); const max = Math.max(...model.values); const span = Math.max(max - min, 1);
  const y = (minor: number) => VIEW.height - VIEW.padY - ((minor - min) / span) * (VIEW.height - 2 * VIEW.padY);
  const first = dayIndex(model.from); const days = Math.max(dayIndex(model.end) - first, 1);
  // Jeder Tag hat dieselbe Breite; ein Wert gilt von Beginn seines Tages bis zum Beginn des nächsten.
  const x = (day: string) => VIEW.padX + ((dayIndex(day) - first) / days) * (VIEW.width - 2 * VIEW.padX);
  const path = (steps: HistoryStep[]) => steps.map((step, i) => `${i ? 'L' : 'M'} ${x(step.from)} ${y(step.minor)} L ${x(nextDay(step.to))} ${y(step.minor)}`).join(' ');
  const rebuilt = model.series[0].rebuiltSince;
  const marks = model.series.flatMap(s => s.marks);
  const markText = (mark: HistoryMark) => t(mark.reference === 'avg7' ? 'historyMarkHeld7' : mark.reference === 'avg30' ? 'historyMarkHeld30' : 'historyMarkHeldV2',
    { day: date(mark.day), raw: money(mark.minor), counted: mark.counted === null ? tv('noValue') : money(mark.counted) });
  const summary = t('historySummary', { name, from: date(model.from), to: date(model.to), count: model.count });

  return (
    <section aria-labelledby={`${uid}-title`} className={cn('grid gap-3 rounded-xl bg-muted/40 p-3 text-card-foreground', className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={`${uid}-title`} className="text-small font-semibold">{named ? t('historyTitleIn', { name, currency }) : t('historyTitle', { name })}</h3>
        <Button type="button" variant="quiet" size="xs" aria-pressed={table} onClick={() => setTable(v => !v)} className="aria-pressed:bg-card aria-pressed:text-foreground">
          {t('historyTable')}
        </Button>
      </div>
      {rebuilt && <p className="text-note text-muted-foreground">{t('historyRebuilt', { date: date(rebuilt) })}</p>}
      {!table && (
        <svg role="img" aria-label={summary} viewBox={`0 0 ${VIEW.width} ${VIEW.height}`} className="h-auto w-full">
          {model.series.map((s, i) => (
            <g key={`${s.source}-${s.field}-${i}`}>
              {/* Ende eines Besitz-Zeitraums: senkrechter Strich, die Linie verbindet nicht darüber hinweg. */}
              {s.breaks.filter(day => day > model.from && day <= model.end).map(day => (
                <line key={`gap-${day}`} x1={x(day)} x2={x(day)} y1={VIEW.padY} y2={VIEW.height - VIEW.padY} stroke="var(--border)" strokeWidth="1" strokeDasharray="2 3" />
              ))}
              {s.blocks.map((steps, j) => <path key={j} d={path(steps)} fill="none" stroke="var(--chart-1)" strokeWidth="2" strokeLinejoin="round" />)}
              {s.marks.map(mark => (
                <circle key={mark.day} cx={(x(mark.day) + x(nextDay(mark.day))) / 2} cy={y(mark.minor)} r="3.5" fill="none" stroke="var(--chart-3)" strokeWidth="2" />
              ))}
            </g>
          ))}
        </svg>
      )}
      {marks.length > 0 && (
        <ul aria-label={t('historyMarks')} className="grid gap-1 text-note">
          {marks.map(mark => <li key={mark.day} className="flex items-start gap-1.5"><span aria-hidden className="mt-0.5 size-2.5 shrink-0 rounded-full border-2 border-chart-3" />{markText(mark)}</li>)}
        </ul>
      )}
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-note text-muted-foreground">
        <li className="flex items-center gap-1.5"><span aria-hidden className="h-0.5 w-5 rounded bg-chart-1" />{tv('value')}</li>
        <li className="flex items-center gap-1.5"><span aria-hidden className="size-2.5 rounded-full border-2 border-chart-3" />{t('historyLegendMark')}</li>
        <li>{t('historyLegendGap')}</li>
      </ul>
      {table && (
        <div role="region" aria-label={t('historyTable')} tabIndex={0} className="max-h-72 overflow-y-auto rounded-md">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('day')}</TableHead>
                <TableHead className="text-right">{tv('value')}</TableHead>
                <TableHead>{t('historyMark')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {model.series.flatMap(s => s.rows.map(row => (
                <TableRow key={`${s.source}-${s.field}-${row.day}`}>
                  <TableCell>{date(row.day)}</TableCell>
                  <TableCell className={cn('text-right tabular-nums', row.minor === null && 'text-muted-foreground')}>{row.minor === null ? tv('noValue') : money(row.minor)}</TableCell>
                  <TableCell>{row.mark ? markText(row.mark) : ''}</TableCell>
                </TableRow>
              )))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}
