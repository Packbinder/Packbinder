import { getTranslations, setRequestLocale } from 'next-intl/server';
import * as admin from '@/app/_lib/admin-actions';
import { gameNameIn, requireAdminPage } from '@/app/_lib/admin-page';
import { MailPanel } from '@/components/app/admin-instance';
import { JobLog, type JobLogRow } from '@/components/app/job-log';
import { Section } from '@/components/app/page-header';
import { listUsers, mailStatus } from '@/core/auth/admin';
import { adminJobLog, type JobLogEntry } from '@/core/jobs/admin-log';
import { sourceModules } from '@/core/modules/sources';
import type { Locale } from '@/i18n/routing';

const LIST_LIMIT = 100;

/** Unter-Tab „Protokoll und Mail“: Mail-Zugang mit Testmail und das Job-Protokoll. */
export default async function AdminLogPage({ params }: { params: Promise<{ locale: Locale }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const ctx = await requireAdminPage(locale);
  const t = await getTranslations({ locale, namespace: 'admin' });
  const gameName = gameNameIn(locale);
  const sourceName = (id: string) => sourceModules().find(s => s.id === id)?.name ?? id;
  const self = (await listUsers(ctx)).find(u => u.id === ctx.userId);
  const jobRows = (await adminJobLog(ctx, { limit: LIST_LIMIT })).map((entry): JobLogRow => jobRow(entry, gameName, sourceName));
  return (
    <>
      <Section id="mail" title={t('mail')}>
        <MailPanel status={mailStatus()} email={self?.email ?? ''} action={admin.sendTestMailAction} />
      </Section>
      <Section id="jobs" title={t('jobs')} description={t('jobsLead')}>
        <JobLog rows={jobRows} />
      </Section>
    </>
  );
}

const JOB_KINDS: Record<string, JobLogRow['job']['kind']> = { 'catalog-sync': 'catalog', 'price-sync': 'prices', 'collection-snapshot': 'snapshot' };
function jobRow(entry: JobLogEntry, gameName: (id: string) => string, sourceName: (id: string) => string): JobLogRow {
  if (entry.kind === 'prices') {
    return { id: entry.id, at: entry.at, status: entry.status, seconds: null, errorCode: null, job: { kind: 'fetch', name: `${sourceName(entry.source)}, ${gameName(entry.gameId)}, ${entry.day}` } };
  }
  const seconds = entry.finishedAt ? Math.max(0, Math.round((Date.parse(entry.finishedAt) - Date.parse(entry.at)) / 1000)) : null;
  const kind = JOB_KINDS[entry.jobId] ?? (entry.jobId.startsWith('addon:') ? 'addon' : 'other');
  return { id: entry.id, at: entry.at, status: entry.status, seconds, errorCode: entry.errorCode, errorDetail: entry.errorDetail, gameName: entry.gameId ? gameName(entry.gameId) : null, job: { kind, name: kind === 'addon' ? entry.jobId.slice('addon:'.length) : entry.jobId } };
}
