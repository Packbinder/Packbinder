import { setRequestLocale } from 'next-intl/server';
import { ResetPasswordForm } from '@/components/app/auth-forms';
import type { Locale } from '@/i18n/routing';

export default async function ResetPasswordPage({ params, searchParams }: { params: Promise<{ locale: Locale }>; searchParams: Promise<{ token?: string | string[] }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const { token } = await searchParams;
  return <ResetPasswordForm token={typeof token === 'string' ? token : ''} />;
}
