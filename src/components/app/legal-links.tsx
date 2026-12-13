import { getTranslations } from 'next-intl/server';
import { connection } from 'next/server';
import { legalTexts } from '@/core/settings';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { getLocale } from 'next-intl/server';

/** Links auf Impressum und Datenschutz, nur wenn der Admin einen Text in dieser Sprache hinterlegt hat. */
export async function LegalLinks() {
  await connection();
  const locale = (await getLocale()) as Locale;
  const texts = legalTexts();
  const t = await getTranslations({ locale, namespace: 'legal' });
  const links = (['imprint', 'privacy'] as const).filter(kind => texts[kind][locale]);
  return (
    <div className="flex flex-wrap items-center justify-center gap-4 text-small text-muted-foreground">
      {links.length > 0 && <nav aria-label={t('nav')} className="flex justify-center gap-4">
      {links.map(kind => <Link key={kind} href={kind === 'imprint' ? '/imprint' : '/privacy'} className="underline underline-offset-4 hover:text-foreground">{t(kind)}</Link>)}
      </nav>}
      <a href={`https://packbinder.com/${locale}/`} className="underline underline-offset-4 pointer-coarse:hit-area hover:text-foreground">{t('aboutPackbinder')}</a>
    </div>
  );
}
