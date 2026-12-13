import { getTranslations, setRequestLocale } from 'next-intl/server';
import { headers } from 'next/headers';
import { register } from '@/app/_lib/auth-actions';
import { sessionUser } from '@/app/_lib/session';
import { AuthCard, RegisterForm } from '@/components/app/auth-forms';
import { countryOptions } from '@/components/app/settings-panels';
import { TextLink } from '@/components/app/text-link';
import { COUNTRIES } from '@/core/auth/countries';
import { registrationState } from '@/core/auth/policy';
import { redirect } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';

// Land aus der Browsersprache vorbelegen (z. B. de-AT → AT), sonst leer.
function countryHint(acceptLanguage: string | null): string {
  const region = acceptLanguage?.split(',').map(part => part.trim().split(';')[0].split('-')[1]?.toUpperCase()).find(r => r && COUNTRIES.includes(r));
  return region ?? '';
}

export default async function RegisterPage({ params }: { params: Promise<{ locale: Locale }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  if (await sessionUser()) return redirect({ href: '/', locale });
  const state = await registrationState();
  if (!state.open) {
    const t = await getTranslations({ locale, namespace: 'auth' });
    return (
      <AuthCard title={t('registrationClosedTitle')} footer={<TextLink href="/sign-in">{t('backToSignIn')}</TextLink>}>
        <p role="status" className="text-small">{t('registrationClosed')}</p>
      </AuthCard>
    );
  }
  return <RegisterForm action={register} firstAccount={state.firstAccount} country={countryHint((await headers()).get('accept-language'))} locale={locale} countries={countryOptions(locale)} />;
}
