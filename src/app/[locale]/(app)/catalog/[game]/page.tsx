import { SearchX } from 'lucide-react';
import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { gameOf, pick, pickName } from '@/app/_lib/collection-data';
import { requirePageUser } from '@/app/_lib/session';
import { CatalogTabs, CostToComplete, PartialBadge, Progress, SetFacts } from '@/components/app/catalog-list';
import { Pager } from '@/components/app/entry-list';
import { Field } from '@/components/app/form-field';
import { LinkTile, TileArrow } from '@/components/app/link-tile';
import { PageHeader } from '@/components/app/page-header';
import { PriceFooter } from '@/components/app/price-footer';
import { sourceNotices } from '@/core/catalog/read';
import { ImageFooter } from '@/components/app/item-image';
import { priceSourceNotes } from '@/app/_lib/collection-view';
import { EmptyState } from '@/components/app/states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { catalogGames, catalogSets, setProgress } from '@/core/catalog/repo/browse';
import { getPathname, redirect } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { catalogFields, catalogQuery } from '@/app/_lib/catalog-view';
import { setAddress } from '@/core/catalog/set-address';

type Search = Promise<Record<string, string | string[] | undefined>>;

/** Spiel im Katalog: Set-Liste, neueste zuerst, filterbar nach Name, Code oder Jahr; reine Sealed-Spiele öffnen die Produkte. */
export default async function CatalogGamePage({ params, searchParams }: { params: Promise<{ locale: Locale; game: string }>; searchParams: Search }) {
  const { locale, game } = await params;
  setRequestLocale(locale);
  const ctx = await requirePageUser(locale);
  const tile = catalogGames(ctx, game).find(g => g.id === game);
  const manifest = gameOf(game);
  if (!tile || !manifest) notFound();
  if (tile.kind === 'sealed') redirect({ href: { pathname: '/catalog/[game]/sealed', params: { game } }, locale });
  const t = await getTranslations({ locale, namespace: 'catalog' });
  const format = await getFormatter({ locale });
  const state = catalogQuery(await searchParams, locale, 'card');
  const fields = catalogFields(locale);
  const sets = catalogSets(ctx, { gameId: game, q: state.q, page: state.page });
  // Master-Set und Kosten bis vollständig der Sets dieser Seite in einem Lauf (Spec Set-Fortschritt A2).
  const progress = await setProgress(ctx, { gameId: game, setIds: sets.rows.map(r => r.id) });
  const hobby = [...progress.values()].some(p => 'hint' in p.costs);
  // Quellen der gezählten Stückpreise in die Fußzeile (Spec Preise §7.7b).
  const notes = priceSourceNotes([...progress.values()].flatMap(p => ('hint' in p.costs ? [] : Object.values(p.costs.cards).flatMap(c => c.sources))));
  const gameName = pick(manifest.names, locale);
  const pageHref = (page: number) => ({ pathname: '/catalog/[game]' as const, params: { game }, query: { ...(state.q ? { [fields.names.q]: state.q } : {}), ...(page > 1 ? { [fields.names.page]: String(page) } : {}) } });
  const from = (sets.page - 1) * sets.pageSize + 1;
  return (
    <>
      <PageHeader title={t('gameTitle', { game: gameName })} description={<Progress owned={tile.cards.owned} total={tile.cards.total} label={t('cardProgress', { owned: tile.cards.owned, total: tile.cards.total })} className="min-w-56" />} />
      <CatalogTabs game={game} active="sets" cards={tile.cards.total > 0} products={tile.products > 0} />
      {/* Bei Hobby einmal über der Liste statt in jeder Zeile. */}
      {hobby && sets.total > 0 && <CostToComplete costs="needs-collector" className="mb-3" />}
      <form action={getPathname({ href: { pathname: '/catalog/[game]', params: { game } }, locale })} method="get" aria-label={t('setFilterLabel')} className="mb-4 flex max-w-xl items-end gap-2">
        <Field id="set-q" label={t('setSearch')} className="flex-1">
          <Input id="set-q" type="search" name={fields.names.q} defaultValue={state.q} maxLength={100} autoComplete="off" enterKeyHint="search" placeholder={t('setSearchPlaceholder')} />
        </Field>
        <Button type="submit" variant="secondary">{t('apply')}</Button>
      </form>
      {sets.total === 0 ? <EmptyState icon={SearchX} title={state.q ? t('empty') : t('emptyGame')} body={state.q ? t('emptyBody') : undefined} /> : (
        <>
          <ul aria-label={t('setsLabel', { game: gameName })} className="grid gap-2">
            {sets.rows.map(set => { const facts = progress.get(set.id); return (
              <li key={set.id}>
                <LinkTile prefetch={false} href={{ pathname: '/catalog/[game]/set/[set]', params: { game, set: setAddress(set) } }} hover="tint" className="flex items-center gap-3 p-3.5">
                  <span className="grid min-w-0 flex-1 gap-1.5">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-semibold">{pickName({ en: set.nameEn, de: set.nameDe }, locale)}</span>
                      <span className="text-note text-muted-foreground">{[set.code, set.releaseDate ? format.dateTime(new Date(`${set.releaseDate.slice(0, 10)}T12:00:00Z`), { year: 'numeric', month: 'short' }) : t('noDate')].join(' · ')}</span>
                      {set.partial && <PartialBadge />}
                    </span>
                    <Progress owned={set.owned} total={set.cards} label={t('cardProgress', { owned: set.owned, total: set.cards })} className="max-w-sm" />
                    {facts && <SetFacts master={facts.master} costs={'hint' in facts.costs ? null : facts.costs.cards} />}
                  </span>
                  <TileArrow />
                </LinkTile>
              </li>
            ); })}
          </ul>
          <Pager from={from} to={from + sets.rows.length - 1} total={sets.total} prevHref={sets.page > 1 ? pageHref(sets.page - 1) : null} nextHref={sets.page < sets.pages ? pageHref(sets.page + 1) : null} />
        </>
      )}
      <PriceFooter notes={notes} />
      <ImageFooter notes={sourceNotices(game).map(n => n[locale])} />
    </>
  );
}
