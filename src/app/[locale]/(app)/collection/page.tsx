import { setRequestLocale } from 'next-intl/server';
import type { Locale } from '@/i18n/routing';
import { CollectionTopView } from './_components/collection-top-view';

export default async function CollectionPage({ params }: { params: Promise<{ locale: Locale }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <CollectionTopView locale={locale} />;
}
