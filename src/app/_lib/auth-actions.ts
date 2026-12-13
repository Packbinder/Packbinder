'use server';
import { headers } from 'next/headers';
import { passkeySignInOptions, verifyPasskeySignIn } from '@/core/auth/passkey';
import { COUNTRIES } from '@/core/auth/countries';
import { signInServer, signUpServer } from '@/core/auth/policy';
import { getRuntime } from '@/core/runtime';
import { fail } from '@/core/collection/rules';
import { publicAction, userAction } from './action';
import { safeNext } from './next-path';

const text = (form: FormData, key: string) => { const v = form.get(key); return typeof v === 'string' ? v : ''; };

// Anmeldung und Registrierung über die Server-Wege des Kerns (Abschnitt, Hooks); die Cookies setzt `nextCookies`.
export const signIn = publicAction(async (form: FormData) => {
  await signInServer({ email: text(form, 'email').trim(), password: text(form, 'password') }, await headers());
  return { next: safeNext(text(form, 'next')) };
});

const registerAccount = publicAction(async (form: FormData) => {
  const name = text(form, 'name').trim();
  if (!name || name.length > 120) fail('INVALID_NAME');
  const country = text(form, 'country');
  if (!COUNTRIES.includes(country)) fail('INVALID_COUNTRY');
  const language = text(form, 'language');
  if (language !== 'de' && language !== 'en') fail('INVALID_LANGUAGE');
  // Öffentlicher Weg (Spec Erster Start §2): auf leerer Instanz nur mit dem Einrichtungscode aus dem Formular.
  const created = await signUpServer({
    email: text(form, 'email').trim(), password: text(form, 'password'), name, country,
    locale: language === 'en' ? 'en' : 'de',
  }, { public: true, setupCode: text(form, 'setupCode') });
  if (created.user.role === 'admin' && created.user.emailVerified) await signInServer({ email: created.user.email, password: text(form, 'password') }, await headers());
  return { ok: true as const };
});

export const signOut = userAction(async () => {
  await getRuntime().auth.api.signOut({ headers: await headers() });
  return {};
});

export const passkeyOptions = publicAction(async () => {
  return passkeySignInOptions(await headers());
});
export const signInPasskey = publicAction(async (response: unknown, next: string) => {
  await verifyPasskeySignIn(await headers(), response);
  return { next: safeNext(next) };
});

/** Öffentliche Registrierung liefert niemals Kontodaten. */
export async function register(form: FormData) {
  const result = await registerAccount(form);
  return result.ok ? { ok: true as const } : result;
}
