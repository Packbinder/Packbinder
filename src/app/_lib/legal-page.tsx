import { getTranslations, setRequestLocale } from 'next-intl/server';
import { connection } from 'next/server';
import { LegalText } from '@/components/app/legal-text';
import { PageHeader } from '@/components/app/page-header';
import { legalTexts } from '@/core/settings';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';

/** Impressum oder Datenschutz (Spec §8.5): öffentlich, Text der Instanz in der Sprache der Seite, als Text gerendert. */
export async function LegalPage({ params, kind }: { params: Promise<{ locale: Locale }>; kind: 'imprint' | 'privacy' }) {
  const { locale } = await params;
  setRequestLocale(locale);
  // Der Text der Instanz steht zur Laufzeit in der Datenbank, nicht beim Bauen.
  await connection();
  const t = await getTranslations({ locale, namespace: 'legal' });
  const text = legalTexts()[kind][locale];
  return (
    <>
      <PageHeader title={t(kind)} />
      {text ? <LegalText text={text} /> : <p className="text-muted-foreground">{t('missing')}</p>}
      <p className="text-small"><Link href="/" className="underline underline-offset-4">{t('back')}</Link></p>
    </>
  );
}
