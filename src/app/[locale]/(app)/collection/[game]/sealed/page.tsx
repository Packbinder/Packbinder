import { setRequestLocale } from 'next-intl/server';
import type { Locale } from '@/i18n/routing';
import { EntryListView, type ListSearch } from '../../_components/entry-list-view';

export default async function GameSealedPage({ params, searchParams }: { params: Promise<{ locale: Locale; game: string }>; searchParams: ListSearch }) {
  const { locale, game } = await params;
  setRequestLocale(locale);
  return <EntryListView locale={locale} kind="sealed" game={game} searchParams={searchParams} />;
}
