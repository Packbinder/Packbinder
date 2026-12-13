'use client';
import { useFormatter, useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { CartesianGrid, Line, LineChart, Tooltip, XAxis, YAxis, type TooltipContentProps } from 'recharts';
import type { NameType, ValueType } from 'recharts/types/component/DefaultTooltipContent';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ChartContainer, ChartTooltipFrame, type ChartConfig } from '@/components/ui/chart';
import { usePrivacyMode } from './privacy';
import { Sensitive } from './value';
import { Disclosure } from '@/components/ui/disclosure';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

// Ein Tagesstand (Spec §7.2a). Ein fehlender Tag fehlt in der Reihe; `valueMinor: null` heißt: kein bewertetes Stück.
export type ChartPoint = {
  day: string; valueMinor: number | null; marketMinor: number | null; fallbackMinor: number | null; costMinor: number | null;
  withoutValue: number; sourceOff: boolean;
  // Preis-Datenstand des Tagesstands; fehlt er (Entwürfe), gilt der Tag selbst.
  priceDay?: string | null;
};
type Kind = 'both' | 'cards' | 'sealed';
/** Reihe einer Währung (Plan Preise T4.7a): eigene Linien, nie mit einer anderen Währung addiert. */
export type CurrencySeries = { currency: string; points: Record<Kind, ChartPoint[]> };
const RANGES = [30, 90, 365] as const;
// Farben je Währung in der Reihenfolge der Kontowährungen: Richtwert, Einstand.
const COLORS = [['var(--chart-1)', 'var(--chart-2)'], ['var(--chart-3)', 'var(--chart-4)'], ['var(--chart-5)', 'var(--chart-2)']] as const;

function dayList(days: number, last: string) {
  const end = Date.parse(`${last}T00:00:00Z`);
  return Array.from({ length: days }, (_, i) => new Date(end - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10));
}

/**
 * Y-Achse in ganzen Euro (Cent-Werte): Schritt 1, 2 oder 5 je Größenordnung, Rand um den Verlauf. Bei flachem Verlauf
 * liegt die Linie in der Mitte; gleiche Beschriftungen wie mit `domain: auto` und gerundeten Euro gibt es so nie.
 */
export function valueTicks(values: (number | null)[]): number[] | undefined {
  const known = values.filter((v): v is number => v !== null);
  if (!known.length) return undefined;
  const lo = Math.min(...known) / 100;
  const hi = Math.max(...known) / 100;
  const raw = Math.max(hi - lo, Math.abs(hi) * 0.1) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(Math.max(raw, 1)));
  const step = [1, 2, 5, 10].map(m => m * magnitude).find(s => s >= raw) ?? 10 * magnitude;
  let start = Math.floor(lo / step) * step;
  let end = Math.ceil(hi / step) * step;
  if (start === end) { start = Math.max(0, start - step); end += step; }
  return Array.from({ length: Math.round((end - start) / step) + 1 }, (_, i) => Math.round((start + i * step) * 100));
}

function Segmented<T extends string | number>({ label, options, value, onChange, format }: { label: string; options: readonly T[]; value: T; onChange: (v: T) => void; format: (v: T) => string }) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-md bg-muted p-0.5">
      {options.map(o => (
        <Button
          key={o}
          type="button"
          variant="quiet"
          size="xs"
          aria-pressed={o === value}
          onClick={() => onChange(o)}
          className="rounded-[calc(var(--radius)*0.5)] px-3 py-1.5 aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-xs"
        >
          {format(o)}
        </Button>
      ))}
    </div>
  );
}

/**
 * Linien-Graph Richtwert gegen Einstand (Spec §8.4) mit zugänglicher Tabelle derselben Werte; je Kontowährung ein Paar Linien und eine
 * eigene Tabelle, nie eine Summe über Währungen (Plan Preise T4.7a). Mit mehreren Währungen trägt die Achse Zahlen ohne Zeichen.
 * Keine Quellennamen im Graphen, Tooltip oder in der Tabelle; die stehen in der Fußzeile der Seite (Spec Preise §7.7b).
 */
// Ein Tag ganz aus Kaufpreis-Ersatz: Sein Wert ist der Einstand und im Privatmodus verdeckt (Gegenlesen #80).
const onlyFallback = (p: ChartPoint) => !p.marketMinor && !!p.fallbackMinor;

export function CollectionChart({ series, end, kinds = ['both', 'cards', 'sealed'] }: { series: CurrencySeries[]; end?: string; kinds?: readonly Kind[] }) {
  const t = useTranslations('collection');
  const tv = useTranslations('value');
  const format = useFormatter();
  const tableId = useId();
  const [range, setRange] = useState<(typeof RANGES)[number]>(90);
  const [kind, setKind] = useState<Kind>(kinds[0]);
  const named = series.length > 1;
  const last = end ?? series.flatMap(s => s.points[kind].map(p => p.day)).sort().at(-1) ?? '1970-01-01';
  // Fehlende Kalendertage als eigene Punkte mit null, damit die Linien dort unterbrochen sind (nie 0, nie verbunden).
  // Privatmodus (Spec Privatmodus §3): keine Linie „Einstand“, und der Tooltip nennt weder Einstand noch die Aufteilung in Markt und Ersatz. Legende und Tabelle verdeckt das CSS schon in der ersten Antwort.
  const privacy = usePrivacyMode();
  // Schlüssel der ersten Währung bleiben `value`/`cost` (CSS-Variablen `--color-value`, `--color-cost`).
  const lines = series.map((s, i) => ({ currency: s.currency, value: i ? `value${i}` : 'value', cost: i ? `cost${i}` : 'cost', colors: COLORS[i % COLORS.length], byDay: new Map(s.points[kind].map(p => [p.day, p])) }));
  const data = dayList(range, last).map(day => ({ day, ...Object.fromEntries(lines.flatMap(l => { const p = l.byDay.get(day); return [[l.value, p && !(privacy && onlyFallback(p)) ? p.valueMinor : null], [l.cost, p?.costMinor ?? null]]; })) }) as { day: string } & Record<string, number | null>);
  const ticks = valueTicks(data.flatMap(d => lines.flatMap(l => (privacy ? [d[l.value]] : [d[l.value], d[l.cost]]))));
  const money = (minor: number, currency: string, compact = false) => format.number(minor / 100, compact ? { style: 'currency', currency, maximumFractionDigits: 0 } : { style: 'currency', currency });
  const axis = (minor: number) => (named ? format.number(minor / 100, { maximumFractionDigits: 0 }) : money(minor, lines[0]?.currency ?? 'EUR', true));
  const date = (day: string, style: 'short' | 'medium' = 'medium') => format.dateTime(new Date(`${day}T12:00:00Z`), style === 'short' ? { day: 'numeric', month: 'short' } : { dateStyle: 'medium' });
  const label = (key: 'value' | 'cost', currency: string) => (named ? tv(key === 'value' ? 'seriesValue' : 'seriesCost', { currency }) : tv(key));
  const config = Object.fromEntries(lines.flatMap(l => [[l.value, { label: label('value', l.currency), color: l.colors[0] }], [l.cost, { label: label('cost', l.currency), color: l.colors[1] }]])) satisfies ChartConfig;

  function TooltipBody({ active, payload }: TooltipContentProps<ValueType, NameType>) {
    const row = active ? (payload?.[0]?.payload as (typeof data)[number] | undefined) : undefined;
    if (!row) return null;
    const found = lines.map(l => ({ l, p: l.byDay.get(row.day) ?? null }));
    const shown = found.filter(f => f.p);
    const head = shown[0]?.p;
    return (
      <ChartTooltipFrame>
        <p className="font-normal">{date(row.day)}</p>
        {!shown.length ? <p className="text-muted-foreground">{t('chartGap')}</p> : shown.map(({ l, p }) => (
          <dl key={l.currency} className="grid grid-cols-[auto_auto] gap-x-4 gap-y-1">
            <dt className="flex items-center gap-1.5"><span aria-hidden className="size-2 rounded-full" style={{ background: l.colors[0] }} />{label('value', l.currency)}</dt>
            <dd className="text-right font-normal tabular-nums">{p!.valueMinor === null ? tv('noValue') : privacy && onlyFallback(p!) ? tv('hiddenAmount') : money(p!.valueMinor, l.currency)}</dd>
            {!privacy && (
              <>
                <dt className="pl-3.5 text-muted-foreground">{tv('market')}</dt>
                <dd className="text-right tabular-nums">{p!.sourceOff ? tv('sourceOff') : p!.marketMinor === null ? tv('noValue') : money(p!.marketMinor, l.currency)}</dd>
                <dt className="pl-3.5 text-muted-foreground">{tv('purchaseFallback')}</dt>
                <dd className="text-right tabular-nums">{p!.fallbackMinor === null ? tv('noValue') : money(p!.fallbackMinor, l.currency)}</dd>
                <dt className="flex items-center gap-1.5"><span aria-hidden className="size-2 rounded-full" style={{ background: l.colors[1] }} />{label('cost', l.currency)}</dt>
                <dd className="text-right font-normal tabular-nums">{p!.costMinor === null ? tv('noValue') : money(p!.costMinor, l.currency)}</dd>
              </>
            )}
            <dt className="col-span-2 text-muted-foreground">{tv('withoutValue', { count: p!.withoutValue })}</dt>
          </dl>
        ))}
        {head && head.priceDay !== null && <p className="text-muted-foreground">{tv('asOf', { date: date(head.priceDay ?? row.day) })}</p>}
      </ChartTooltipFrame>
    );
  }

  return (
    <Card as="section" aria-labelledby={`${tableId}-title`} className="grid gap-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id={`${tableId}-title`} className="font-semibold">{t('chartTitle')}</h2>
        <div className="flex flex-wrap gap-2">
          <Segmented label={t('chartRange')} options={RANGES} value={range} onChange={setRange} format={v => t('days', { count: v })} />
          {kinds.length > 1 && <Segmented label={t('chartKind')} options={kinds} value={kind} onChange={setKind} format={v => t(v)} />}
        </div>
      </div>
      {lines.map(l => {
        const valued = data.filter(d => d[l.value] !== null);
        const first = valued[0]; const lastValued = valued.at(-1);
        return first && lastValued && <p key={l.currency} className="sr-only">{t('chartSummary', { from: money(first[l.value] ?? 0, l.currency), to: money(lastValued[l.value] ?? 0, l.currency), days: range })}</p>;
      })}
      <ChartContainer config={config} className="aspect-[4/3] w-full sm:aspect-[2/1]" aria-hidden>
        <LineChart data={data} margin={{ left: 4, right: 8, top: 8 }} accessibilityLayer={false}>
          <CartesianGrid vertical={false} />
          <XAxis dataKey="day" tickLine={false} axisLine={false} tickMargin={8} minTickGap={28} tickFormatter={d => date(d, 'short')} />
          <YAxis tickLine={false} axisLine={false} width={64} domain={ticks ? [ticks[0], ticks.at(-1)!] : ['auto', 'auto']} ticks={ticks} interval={0} tickFormatter={v => axis(v)} />
          <Tooltip cursor content={TooltipBody} />
          {!privacy && lines.map(l => <Line key={l.cost} dataKey={l.cost} name={label('cost', l.currency)} type="stepAfter" stroke={`var(--color-${l.cost})`} strokeWidth={2} strokeDasharray="5 4" dot={false} connectNulls={false} isAnimationActive={false} />)}
          {lines.map(l => <Line key={l.value} dataKey={l.value} name={label('value', l.currency)} type="monotone" stroke={`var(--color-${l.value})`} strokeWidth={2.5} dot={false} connectNulls={false} isAnimationActive={false} />)}
        </LineChart>
      </ChartContainer>
      <ul className="flex flex-wrap gap-x-5 gap-y-1 text-note text-muted-foreground">
        {lines.map(l => [
          <li key={l.value} className="flex items-center gap-2"><span aria-hidden className="h-0.5 w-5 rounded" style={{ background: l.colors[0] }} />{label('value', l.currency)}</li>,
          <li key={l.cost} data-sensitive-block="" className="flex items-center gap-2"><span aria-hidden className="h-0 w-5 border-t-2 border-dashed" style={{ borderColor: l.colors[1] }} />{label('cost', l.currency)}</li>,
        ])}
        <li>{t('chartGap')}</li>
      </ul>
      <Disclosure summary={t('chartTable')}>
        <div role="region" aria-label={t('chartTable')} tabIndex={0} className="mt-2 grid max-h-80 gap-4 overflow-y-auto rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring">
          {lines.map(l => (
            <Table key={l.currency}>
              {named && <caption className="caption-bottom pt-2 text-left text-note text-muted-foreground">{tv('seriesTable', { currency: l.currency })}</caption>}
              <TableHeader><TableRow><TableHead>{t('day')}</TableHead><TableHead className="text-right">{tv('value')}</TableHead><TableHead data-sensitive-block="" className="text-right">{tv('market')}</TableHead><TableHead data-sensitive-block="" className="text-right">{tv('purchaseFallback')}</TableHead><TableHead data-sensitive-block="" className="text-right">{tv('cost')}</TableHead><TableHead className="text-right">{tv('piecesWithoutValue')}</TableHead><TableHead>{tv('priceDay')}</TableHead></TableRow></TableHeader>
              <TableBody>
                {[...data].reverse().map(d => {
                  const p = l.byDay.get(d.day);
                  return (
                    <TableRow key={d.day}>
                      <TableCell>{date(d.day)}</TableCell>
                      <TableCell className="text-right tabular-nums">{p ? (p.valueMinor === null ? tv('noValue') : onlyFallback(p) ? <Sensitive>{money(p.valueMinor, l.currency)}</Sensitive> : money(p.valueMinor, l.currency)) : t('chartGap')}{p?.sourceOff && <span className="ml-1 text-note text-muted-foreground">({tv('sourceOff')})</span>}</TableCell>
                      <TableCell data-sensitive-block="" className="text-right tabular-nums">{p ? (p.sourceOff ? tv('sourceOff') : p.marketMinor === null ? tv('noValue') : money(p.marketMinor, l.currency)) : ''}</TableCell>
                      <TableCell data-sensitive-block="" className="text-right tabular-nums">{p?.fallbackMinor != null ? money(p.fallbackMinor, l.currency) : ''}</TableCell>
                      <TableCell data-sensitive-block="" className="text-right tabular-nums">{p ? (p.costMinor === null ? tv('noValue') : money(p.costMinor, l.currency)) : ''}</TableCell>
                      <TableCell className="text-right tabular-nums">{p?.withoutValue ?? ''}</TableCell>
                      <TableCell>{p && p.priceDay !== null ? date(p.priceDay ?? d.day) : ''}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          ))}
        </div>
      </Disclosure>
    </Card>
  );
}
