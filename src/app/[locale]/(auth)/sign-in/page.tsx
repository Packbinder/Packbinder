import { redirect as redirectNext } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { passkeyOptions, signInPasskey, signIn } from '@/app/_lib/auth-actions';
import { safeNext } from '@/app/_lib/next-path';
import { sessionUser } from '@/app/_lib/session';
import { SignInForm } from '@/components/app/auth-forms';
import { registrationState } from '@/core/auth/policy';
import { redirect } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';

type Search = Promise<Record<string, string | string[] | undefined>>;

export default async function SignInPage({ params, searchParams }: { params: Promise<{ locale: Locale }>; searchParams: Search }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const search = await searchParams;
  const next = safeNext(search.next) ?? undefined;
  if (await sessionUser()) {
    if (next) return redirectNext(next);
    return redirect({ href: '/', locale });
  }
  // Leere Instanz: zuerst das Erstkonto anlegen.
  if ((await registrationState()).firstAccount) return redirect({ href: '/register', locale });
  return <SignInForm passkeyActions={{ options: passkeyOptions, verify: signInPasskey }} action={signIn} next={next} expired={search.expired === '1'} deleted={search.deleted === '1'} />;
}
