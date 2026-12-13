import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { errorCode } from '@/app/_lib/errors';
import { requirePageUser } from '@/app/_lib/session';
import { AddonPageView } from '@/components/app/addon-page';
import { ErrorState } from '@/components/app/states';
import { runAddonPage } from '@/core/addons/host';
import type { AddonPage } from '@/core/addons/public';
import type { Locale } from '@/i18n/routing';

const SEGMENT = /^[a-z0-9_-]+$/;

/**
 * Addon-Seite unter `/[locale]/settings/addons/<id>/…` (Plan M5 C3, seit dem Entscheid Oliver 23.10.2026 im Tab Addons): der Handler läuft mit dem Kontext der Sitzung und liefert ein
 * geprüftes Ansichtsmodell, das die Kern-Bausteine als Text rendern. Unbekannt oder ausgeschaltet: 404.
 */
export default async function AddonPageRoute({ params }: { params: Promise<{ locale: Locale; addon: string; path: string[] }> }) {
  const { locale, addon, path } = await params;
  setRequestLocale(locale);
  const ctx = await requirePageUser(locale);
  if (!SEGMENT.test(addon) || !path.every(segment => SEGMENT.test(segment))) notFound();
  let page: AddonPage;
  try {
    page = await runAddonPage(ctx, addon, `/${path.join('/')}`);
  } catch (error) {
    const code = errorCode(error);
    if (code === 'NOT_FOUND' || code === 'NOT_ELIGIBLE') notFound();
    const te = await getTranslations({ locale, namespace: 'errors' });
    return <ErrorState title={te(code === 'ADDON_PAGE_INVALID' ? 'ADDON_PAGE_INVALID' : 'unknown')} />;
  }
  return <AddonPageView page={page} />;
}
