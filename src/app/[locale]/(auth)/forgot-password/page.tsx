import { setRequestLocale } from 'next-intl/server';
import { connection } from 'next/server';
import { ForgotPasswordForm } from '@/components/app/auth-forms';
import { getRuntime } from '@/core/runtime';
import type { Locale } from '@/i18n/routing';

export default async function ForgotPasswordPage({ params }: { params: Promise<{ locale: Locale }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  await connection();
  // Ohne Mail-Schlüssel nur der Hinweis, beim Admin zu melden (Plan M5, A1).
  return <ForgotPasswordForm byMail={getRuntime().sendMail !== null} />;
}
