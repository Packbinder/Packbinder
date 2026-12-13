import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AuthCard } from '@/components/app/auth-forms';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';

/**
 * Abmeldeseite des Monatsberichts (Spec Monatsbericht §2.1): öffentlich, ohne Sitzung. Der Aufruf ändert nichts, damit Link-Vorschauen von
 * Mailprogrammen nichts auslösen; erst der Knopf schickt den Token an `POST /api/monthly-report/unsubscribe`, die Antwort führt mit `status` hierher zurück.
 */
export default async function MonthlyReportUnsubscribePage({ params, searchParams }: { params: Promise<{ locale: Locale }>; searchParams: Promise<{ token?: string | string[]; status?: string | string[] }> }) {
  const { locale } = await params; setRequestLocale(locale);
  const { token, status } = await searchParams;
  const t = await getTranslations({ locale, namespace: 'monthly_report' });
  if (status === 'done') return <AuthCard title={t('doneTitle')}><p role="status" className="text-small">{t('done')}</p><Button asChild variant="secondary"><Link href="/sign-in">{t('signIn')}</Link></Button></AuthCard>;
  if (status === 'invalid' || typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
    return <AuthCard title={t('invalidTitle')}><p role="status" className="text-small">{t('invalid')}</p><Button asChild variant="secondary"><Link href="/sign-in">{t('signIn')}</Link></Button></AuthCard>;
  }
  return (
    <AuthCard title={t('title')} lead={t('lead')}>
      <form method="post" action={`/api/monthly-report/unsubscribe?locale=${locale}`} className="grid gap-3">
        <Input type="hidden" name="token" defaultValue={token} />
        <Button type="submit">{t('submit')}</Button>
      </form>
    </AuthCard>
  );
}
