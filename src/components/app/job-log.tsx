'use client';
import { useFormatter, useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/badge';
import { TableCard, Tile, TileList } from '@/components/ui/responsive-list';
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { EmptyNote } from './states';

/** Ein Eintrag des Job-Protokolls, fertig benannt vom Server (Spiel- und Quellennamen aus den Modulen). */
export type JobLogRow = {
  id: string; at: string; status: 'running' | 'ok' | 'error' | 'off'; seconds: number | null; errorCode: string | null;
  errorDetail?: 'gameUnavailable' | null; gameName?: string | null;
  job: { kind: 'catalog' | 'prices' | 'fetch' | 'snapshot' | 'addon' | 'other'; name: string };
};
const JOB_KEY = { catalog: 'jobCatalog', prices: 'jobPrices', fetch: 'jobFetch', snapshot: 'jobSnapshot', addon: 'jobAddon', other: 'jobOther' } as const;
const STATUS_KEY = { ok: 'statusOk', error: 'statusFailed', running: 'statusRunning', off: 'statusOff' } as const;
const badge = (s: JobLogRow['status']) => (s === 'ok' ? 'secondary' : s === 'error' ? 'destructive' : 'muted');

/** Job-Protokoll der letzten 30 Tage (Spec §8.5): Status und Fehlercode als Meldung, nie Rohtext. Am Handy als Liste. */
export function JobLog({ rows }: { rows: JobLogRow[] }) {
  const t = useTranslations('admin');
  const format = useFormatter();
  const te = useTranslations('errors');
  if (!rows.length) return <EmptyNote>{t('jobsEmpty')}</EmptyNote>;
  const when = (at: string) => format.dateTime(new Date(at), { dateStyle: 'short', timeStyle: 'short' });
  const label = (row: JobLogRow) => [t(JOB_KEY[row.job.kind], { name: row.job.name }), row.gameName].filter(Boolean).join(' · ');
  const duration = (row: JobLogRow) => (row.seconds === null ? '' : t('seconds', { count: format.number(row.seconds) }));
  // Bekannte Codes als Meldung; unbekannte Codes erhalten einen sicheren allgemeinen Hinweis, ohne Rohtext.
  const note = (row: JobLogRow) => (!row.errorCode ? '' : `${row.errorCode}: ${row.errorDetail ? t(row.errorDetail) : te.has(row.errorCode as 'unknown') ? te(row.errorCode as 'unknown') : te('unknown')}`);
  return (
    <>
      <TileList aria-label={t('jobs')}>
        {rows.map(row => (
          <Tile key={row.id} className="gap-1">
            <div className="flex items-center justify-between gap-2"><span className="font-semibold">{label(row)}</span><Badge variant={badge(row.status)}>{t(STATUS_KEY[row.status])}</Badge></div>
            <p className="text-note text-muted-foreground tabular-nums">{[when(row.at), duration(row)].filter(Boolean).join(', ')}</p>
            {note(row) && <p className="text-small">{note(row)}</p>}
          </Tile>
        ))}
      </TileList>
      <TableCard caption={t('jobs')}>
        <TableHeader><TableRow><TableHead>{t('colWhen')}</TableHead><TableHead>{t('colJob')}</TableHead><TableHead>{t('colStatus')}</TableHead><TableHead className="text-right">{t('colDuration')}</TableHead><TableHead>{t('colNote')}</TableHead></TableRow></TableHeader>
        <TableBody>
          {rows.map(row => (
            <TableRow key={row.id}>
              <TableCell className="tabular-nums">{when(row.at)}</TableCell>
              <TableCell className="whitespace-normal">{label(row)}</TableCell>
              <TableCell><Badge variant={badge(row.status)}>{t(STATUS_KEY[row.status])}</Badge></TableCell>
              <TableCell className="text-right tabular-nums">{duration(row)}</TableCell>
              <TableCell className="whitespace-normal text-muted-foreground">{note(row)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </TableCard>
    </>
  );
}
