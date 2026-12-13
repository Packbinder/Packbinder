import { setRequestLocale } from 'next-intl/server';
import { redirect } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';

/** `/settings` führt auf den ersten Tab „Konto“ (Entscheid Oliver 23.10.2026); vorübergehend, damit der Standard-Tab wechseln kann. */
export default async function SettingsPage({ params }: { params: Promise<{ locale: Locale }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return redirect({ href: '/settings/account', locale });
}
