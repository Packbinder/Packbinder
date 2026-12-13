import { cookies, headers } from 'next/headers';
import { cache } from 'react';
import { requireUser, type UserContext } from '@/core/auth/context';
import { redirect } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { errorCode } from './errors';
import { safeNext } from './next-path';
import { PATH_HEADER } from './path-header';


/**
 * Header der Anfrage mit den Cookies, wie sie nach einer Server Action stehen: Der Passwortwechsel ersetzt die Sitzung,
 * und die Seite wird im selben Request neu gerendert; mit dem alten Cookie ginge es sonst zur Anmeldung.
 */
export async function sessionHeaders(): Promise<Headers> {
  const result = new Headers(await headers());
  const jar = (await cookies()).toString();
  if (jar) result.set('cookie', jar);
  else result.delete('cookie');
  return result;
}

/** Sitzung der Anfrage oder null; je Anfrage einmal gelesen. */
export const sessionUser = cache(async (): Promise<UserContext | null> => {
  try {
    return await requireUser(await sessionHeaders());
  } catch (error) {
    if (errorCode(error) === 'UNAUTHORIZED') return null;
    throw error;
  }
});

/** Für Seiten im angemeldeten Bereich: ohne Sitzung zur Anmeldung, mit Rücksprung auf diese Seite. */
export async function requirePageUser(locale: Locale): Promise<UserContext> {
  const user = await sessionUser();
  if (user) return user;
  const next = safeNext((await headers()).get(PATH_HEADER));
  return redirect({ href: { pathname: '/sign-in', query: next ? { next } : {} }, locale });
}
