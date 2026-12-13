import { CalendarRange, CircleHelp, Heart, Layers, Package } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import type { ComponentProps, ReactNode } from 'react';
import { createFolderAction, deleteFolderAction, renameFolderAction } from '@/app/_lib/collection-actions';
import { chartSeries, filterGames, gameOf, pick, today } from '@/app/_lib/collection-data';
import { currencyTotals, marketNotes, priceSourceNotes } from '@/app/_lib/collection-view';
import { PriceFooter } from '@/components/app/price-footer';
import { requirePageUser } from '@/app/_lib/session';
import { CollectionChart } from '@/components/app/collection-chart';
import { ArchiveLink, FirstRun, NothingYet } from '@/components/app/collection-states';
import { ARCHIVE_PARAM } from '@/components/app/archive-view';
import { OrderedTile } from '@/components/app/ordered-tile';
import { FolderManager } from '@/components/app/folder-manager';
import { LinkTile, TileArrow } from '@/components/app/link-tile';
import { PageHeader, Section } from '@/components/app/page-header';
import { AfterDiscount, TotalsHero, PriceNotice } from '@/components/app/value';
import { listFolders } from '@/core/collection/commands';
import { pendingOverview } from '@/core/collection/pending';
import { entryCounts, orderedSummary } from '@/core/collection/repo/list';
import { wishlistCount } from '@/core/collection/repo/wishlist';
import { collectionValue } from '@/core/pricing/value';
import { accountCurrencies } from '@/core/pricing/currency';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { Card } from '@/components/ui/card';

type Href = ComponentProps<typeof Link>['href'];

function SubPage({ href, title, lead, count }: { href: Href; icon: ReactNode; title: ReactNode; lead: ReactNode; count: ReactNode }) {
  return (
    <LinkTile href={href} className="flex items-center gap-3 p-4">

      <span className="grid min-w-0 flex-1 gap-0.5"><span className="font-semibold">{title}</span><span className="text-note text-muted-foreground">{lead}</span></span>
      <span className="text-small font-normal tabular-nums text-muted-foreground">{count}</span>
      <TileArrow />
    </LinkTile>
  );
}

/**
 * Bestand-Oberseite (Spec §8.4), gesamt oder als Spiel-Ansicht: Kennzahlen getrennt nach Karten und Sealed, Graph aus dem
 * Tagesstand, Einstieg in die Unterseiten; die Ordner-Verwaltung nur gesamt (Ordner haben keinen Graphen).
 */
export async function CollectionTopView({ locale, game }: { locale: Locale; game?: string }) {
  const ctx = await requirePageUser(locale);
  const manifest = game ? gameOf(game) : null;
  if (game && !manifest) notFound();
  const t = await getTranslations({ locale, namespace: 'collection' });
  const tc = await getTranslations({ locale, namespace: 'common' });
  const title = manifest ? t('gameView', { game: pick(manifest.names, locale) }) : t('title');
  const games = filterGames(locale);
  if (!games.length && !game) return <><PageHeader title={title} /><FirstRun admin={ctx.role === 'admin'} /></>;
  const currencies = await accountCurrencies(ctx);
  const [value, counts, folders, chart, pending, ordered] = await Promise.all([collectionValue(ctx, { gameId: game }), entryCounts(ctx), listFolders(ctx), chartSeries(ctx, game, currencies),
    game ? null : pendingOverview(ctx), game ? null : orderedSummary(ctx)]);
  // Je Kontowährung getrennt, nie addiert (Plan Preise T4.7a); Stückzahlen sind in jeder Währung dieselben.
  const day = today();
  const shown = currencyTotals(value, currencies).map(p => p.currency);
  const cards = currencyTotals(value, currencies, s => s.byKind.card, day);
  const sealed = currencyTotals(value, currencies, s => s.byKind.sealed, day);
  // Fußzeile: Quellen der Kennzahlen und des Graphen (Spec Preise §7.7b); ohne Posten nur die des Graphen.
  const notes = priceSourceNotes([...marketNotes(value, shown), ...chart.notes].map(n => ({ source: n.id, currency: n.currency, priceDay: n.day })));
  const withCards = !manifest || manifest.kind === 'full';
  const archived = counts.archived.opened + counts.archived.sold;
  const cardsHref: Href = game ? { pathname: '/collection/[game]/cards', params: { game } } : '/collection/cards';
  const sealedHref: Href = game ? { pathname: '/collection/[game]/sealed', params: { game } } : '/collection/sealed';
  const folderSection = !game && (
    <Section id="folders" title={t('folders')}>
      <FolderManager actions={{ create: createFolderAction, rename: renameFolderAction, remove: deleteFolderAction }}
        folders={folders.map(f => ({ id: f.id, name: f.name, entries: counts.byFolder[f.id] ?? 0 }))} />
    </Section>
  );
  // „Zu klären (n)“ aus dem Umzug (Nachtrag Abgleich §2), nur gesamt und nur bei n > 0; bei n = 0 verschwindet der Eintrag.
  const pendingLink = pending && pending.count > 0 && (
    <div className="mb-4"><SubPage href="/collection/pending" icon={<CircleHelp aria-hidden className="size-5" />} title={t('pendingTitle')} lead={t('pendingLead')} count={pending.count} /></div>
  );
  // Wunschliste und Rückblick nur gesamt, auch ohne Posten: Wünsche entstehen oft vor dem ersten Eintrag (Spec Wunschliste §1).
  const moreLinks = !game && (
    <div className="mt-4 grid gap-3">
      <SubPage href="/collection/wishlist" icon={<Heart aria-hidden className="size-5" />} title={t('wishlistTitle')} lead={t('wishlistLead')} count={wishlistCount(ctx)} />
      <SubPage href="/collection/review" icon={<CalendarRange aria-hidden className="size-5" />} title={t('reviewTitle')} lead={t('reviewLead')} count="" />
    </div>
  );
  // Der Graph hängt an vorhandenen Tagesständen, nicht an der heutigen Postenzahl: Historie bleibt nach dem Löschen.
  const chartBlock = chart.empty
    ? counts.total > 0 && <Card as="section" className="grid gap-2 p-5 p-5"><h2 className="font-semibold">{t('chartTitle')}</h2><p className="text-small text-muted-foreground">{t('chartEmpty')}</p></Card>
    : <CollectionChart series={chart.series} end={chart.end} kinds={withCards ? undefined : ['sealed']} />;
  return (
    <>
      <PageHeader title={title} quiet={counts.total > 0} />
      {pendingLink}
      {ordered && ordered.pieces > 0 && <OrderedTile summary={ordered} cardsHref={{ pathname: '/collection/cards', query: { archiv: ARCHIVE_PARAM.ordered } }} sealedHref={{ pathname: '/collection/sealed', query: { archiv: ARCHIVE_PARAM.ordered } }} />}
      {counts.total === 0 ? <><NothingYet kinds={withCards ? ['card', 'sealed'] : ['sealed']} game={game} />{archived > 0 && <ArchiveLink game={game} label={t('openedCount', { count: archived })} />}{chartBlock && <div className="mt-4">{chartBlock}</div>}</> : (
        <>
          <PriceNotice totals={currencyTotals(value, currencies)} />
          {value.valueRulesOn && <div className="mb-2"><AfterDiscount /></div>}
          <div className="grid gap-8">{currencyTotals(value, currencies, s => s.total, day).map((part, i) => <TotalsHero key={part.currency} total={part} cards={withCards ? cards[i] : undefined} sealed={sealed[i]} named={currencies.length > 1} compact={i > 0} />)}</div>
          <div className="mt-4">{chartBlock}</div>
          <div className="mt-4 grid gap-3">
            {withCards && <SubPage href={cardsHref} icon={<Layers aria-hidden className="size-5" />} title={t('cards')} lead={t('cardsLead')} count={tc('pieces', { count: cards[0].pieces })} />}
            <SubPage href={sealedHref} icon={<Package aria-hidden className="size-5" />} title={t('sealed')} lead={t('sealedLead')} count={tc('pieces', { count: sealed[0].pieces })} />
          </div>
          {/* „n geöffnet oder verkauft“ mit Verweis ins Archiv (Spec Öffnen §5). */}
          {archived > 0 && <ArchiveLink game={game} label={t('openedCount', { count: archived })} />}
          {folderSection}
        </>
      )}
      {moreLinks}
      <PriceFooter notes={notes} discounted={!!value.valueRulesOn} importedUntil={chart.importedUntil} />
    </>
  );
}
