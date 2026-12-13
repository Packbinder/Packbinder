import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AuthCard } from '@/components/app/auth-forms';
import { Button } from '@/components/ui/button';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { confirmEmail } from '@/core/auth/email-verification';
import { getRuntime } from '@/core/runtime';

export default async function VerifyPage({ params, searchParams }: { params: Promise<{ locale: Locale }>; searchParams: Promise<{ token?: string | string[] }> }) {
  const { locale } = await params; setRequestLocale(locale);
  const { token } = await searchParams;
  const confirmed = typeof token === 'string' && confirmEmail(getRuntime().db, token);
  const t = await getTranslations({ locale, namespace: 'auth' });
  return <AuthCard title={t(confirmed ? 'verifyTitle' : 'verifyInvalidTitle')}>
    <p role="status" className="text-small">{t(confirmed ? 'verifyDone' : 'verifyInvalid')}</p>
    <Button asChild><Link href="/sign-in">{t('signIn')}</Link></Button>
  </AuthCard>;
}
