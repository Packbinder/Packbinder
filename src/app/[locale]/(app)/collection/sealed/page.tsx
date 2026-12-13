import { setRequestLocale } from 'next-intl/server';
import type { Locale } from '@/i18n/routing';
import { EntryListView, type ListSearch } from '../_components/entry-list-view';

export default async function SealedPage({ params, searchParams }: { params: Promise<{ locale: Locale }>; searchParams: ListSearch }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <EntryListView locale={locale} kind="sealed" searchParams={searchParams} />;
}
