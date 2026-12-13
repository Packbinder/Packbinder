import { setRequestLocale } from 'next-intl/server';
import type { Locale } from '@/i18n/routing';
import { CollectionTopView } from '../_components/collection-top-view';

/** Spiel-Ansicht: dieselbe Oberseite, auf ein Spiel begrenzt, mit eigener Adresse (Spec §8.4). */
export default async function GamePage({ params }: { params: Promise<{ locale: Locale; game: string }> }) {
  const { locale, game } = await params;
  setRequestLocale(locale);
  return <CollectionTopView locale={locale} game={game} />;
}
