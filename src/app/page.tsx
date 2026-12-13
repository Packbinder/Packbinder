import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getRuntime } from '@/core/runtime';
import { pickLocale } from '@/i18n/pick-locale';

// `/` (Spec §8.1): Sprache des Kontos, sonst die des Browsers, sonst Englisch.
export default async function Root() {
  const h = await headers();
  const session = await getRuntime().auth.api.getSession({ headers: h });
  redirect(`/${pickLocale((session?.user as { locale?: string } | undefined)?.locale, h.get('accept-language'))}`);
}
