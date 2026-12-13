import { CalendarDays } from 'lucide-react';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { pick } from '@/app/_lib/collection-data';
import { requirePageUser } from '@/app/_lib/session';
import { Progress } from '@/components/app/catalog-list';
import { FirstRun } from '@/components/app/collection-states';
import { LinkTile, TileArrow } from '@/components/app/link-tile';
import { PageHeader } from '@/components/app/page-header';
import { TextLink } from '@/components/app/text-link';
import { catalogGames } from '@/core/catalog/repo/browse';
import type { Locale } from '@/i18n/routing';

/** Katalog (Nachtrag Katalog-Ansicht): je eingeschaltetes Spiel eine Kachel mit Zahl der Sets bzw. Produkte und eigenem Fortschritt. */
export default async function CatalogPage({ params }: { params: Promise<{ locale: Locale }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const ctx = await requirePageUser(locale);
  const t = await getTranslations({ locale, namespace: 'catalog' });
  const games = catalogGames(ctx);
  return (
    <>
      <PageHeader title={t('title')} description={t('description')} actions={games.length > 0 && <TextLink href="/catalog/calendar" className="inline-flex items-center gap-1.5 text-small"><CalendarDays aria-hidden className="size-4" />{t('calendarLink')}</TextLink>} />
      {!games.length ? <FirstRun admin={ctx.role === 'admin'} /> : (
        <ul aria-label={t('gamesLabel')} className="grid gap-0">
          {games.map(game => {
            const sealed = game.kind === 'sealed';
            const owned = sealed ? game.ownedProducts : game.cards.owned; const total = sealed ? game.products : game.cards.total;
            return (
              <li key={game.id}>
                <LinkTile href={{ pathname: '/catalog/[game]', params: { game: game.id } }} className="grid gap-3 p-4">
                  <span className="flex items-center gap-3">

                    <span className="grid min-w-0 flex-1 gap-0.5">
                      <span className="font-semibold">{pick(game.names, locale)}</span>
                      <span className="text-note text-muted-foreground">{sealed ? t('products', { count: game.products }) : [t('sets', { count: game.sets }), game.products ? t('products', { count: game.products }) : ''].filter(Boolean).join(' · ')}</span>
                    </span>
                    <TileArrow />
                  </span>
                  <Progress owned={owned} total={total} label={sealed ? t('productProgress', { owned, total }) : t('cardProgress', { owned, total })} />
                </LinkTile>
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-6 flex items-center gap-2 text-note text-muted-foreground">{t('priceNote')}</p>
    </>
  );
}
