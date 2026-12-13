import { SearchX } from 'lucide-react';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { catalogPriceLines, onlyCurrencies } from '@/app/_lib/catalog-data';
import { historyNotes, priceSourceNotes } from '@/app/_lib/collection-view';
import { catalogFields, catalogQuery, catalogSearch, catalogSortTarget, type CatalogState } from '@/app/_lib/catalog-view';
import { gameOf, pick, pickName } from '@/app/_lib/collection-data';
import { requirePageUser } from '@/app/_lib/session';
import { correctionTargets } from '@/app/_lib/catalog-correction';
import { CatalogCards, CatalogFilter, CatalogListLoading, CatalogTabs, MinValueNote, Progress } from '@/components/app/catalog-list';
import { accountCurrencies, BASE_CURRENCY } from '@/core/pricing/currency';
import { priceProfile, priceVisibility } from '@/core/pricing/visibility';

import { Pager } from '@/components/app/entry-list';
import { PageHeader } from '@/components/app/page-header';
import { EmptyState } from '@/components/app/states';
import { PriceFooter } from '@/components/app/price-footer';
import { sourceNotices } from '@/core/catalog/read';
import { ImageFooter } from '@/components/app/item-image';
import type { PriceHistoryData } from '@/components/app/price-history';
import { catalogImagePaths, imageAttributions } from '@/core/images/catalog';
import { getRuntime } from '@/core/runtime';
import { itemHistories } from '@/core/pricing/visibility';
import { catalogCardRarities, catalogCardSets, catalogGameCards, catalogGames, type GameCardSort } from '@/core/catalog/repo/browse';
import type { UserContext } from '@/core/auth/types';
import { setAddress } from '@/core/catalog/set-address';
import { getPathname } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';

type Search = Promise<Record<string, string | string[] | undefined>>;

/**
 * Alle Karten eines Spiels (Spec Karten §1): seitenweise, Suche nach Name und Nummer, Filter nach Set, Seltenheit und alle/fehlend/im Bestand,
 * Sortierung nach Set und Nummer, Name oder Wert in beiden Richtungen (Spec TCG-27); jede Zeile nennt ihr Set mit Verweis. Spiele ohne
 * Einzelkarten haben die Seite nicht. Kopf, Reiter und Filter erscheinen sofort, die Liste lädt dahinter (Suspense).
 */
export default async function CatalogGameCardsPage({ params, searchParams }: { params: Promise<{ locale: Locale; game: string }>; searchParams: Search }) {
  const { locale, game } = await params;
  setRequestLocale(locale);
  const ctx = await requirePageUser(locale);
  const tile = catalogGames(ctx, game).find(g => g.id === game);
  const manifest = gameOf(game);
  if (!tile || !manifest || tile.kind !== 'full') notFound();
  const t = await getTranslations({ locale, namespace: 'catalog' });
  const state = catalogQuery(await searchParams, locale, 'cards');
  const sets = catalogCardSets(ctx, game);
  // Nur Sets dieses Spiels mit Karten; ein unbekanntes Set in der Adresse gilt als kein Filter.
  const setId = sets.some(s => s.id === state.set) ? state.set : undefined;
  // Die Auswahl gilt für das gewählte Set; eine dort nicht vorhandene Seltenheit gilt ebenfalls als kein Filter.
  const rarities = catalogCardRarities(ctx, game, setId);
  const rarity = state.rarity && rarities.includes(state.rarity) ? state.rarity : undefined;
  const gameName = pick(manifest.names, locale);
  const href = { pathname: '/catalog/[game]/cards' as const, params: { game } };
  // Mindestwert (Spec TCG-27 §2b) nur, wenn das Konto fremde Preise sieht (ab Sammler); Beträge in der ersten Kontowährung.
  const currency = (await accountCurrencies(ctx))[0] ?? BASE_CURRENCY; const seesAll = priceVisibility(priceProfile(getRuntime().db)).current === 'all';
  const shown = { ...state, set: setId, rarity, minValue: seesAll ? state.minValue : undefined };
  const setOptions = sets.map(s => ({ value: s.id, label: `${pickName({ en: s.nameEn, de: s.nameDe }, locale)} (${s.code})` }));
  return (
    <>
      <PageHeader title={t('gameTitle', { game: gameName })} description={<Progress owned={tile.cards.owned} total={tile.cards.total} label={t('cardProgress', { owned: tile.cards.owned, total: tile.cards.total })} className="min-w-56" />} />
      <CatalogTabs game={game} active="cards" cards products={tile.products > 0} />
      <CatalogFilter action={getPathname({ href, locale })} kind="cards" fields={catalogFields(locale)} state={shown} sets={setOptions} rarities={rarities} minValueCurrency={seesAll ? currency : undefined} />
      {shown.minValue !== undefined && <MinValueNote kind="cards" value={shown.minValue} currency={currency} removeHref={{ ...href, query: catalogSearch(locale, 'cards', { ...shown, page: 1, minValue: undefined }) }} />}
      {state.q && <p className="mb-3 text-small text-muted-foreground" role="status">{t('match', { q: state.q })}</p>}
      <Suspense key={JSON.stringify(catalogSearch(locale, 'cards', shown))} fallback={<CatalogListLoading />}>
        <GameCardList ctx={ctx} game={game} locale={locale} shown={shown} cardsTotal={tile.cards.total} />
      </Suspense>
      <ImageFooter notes={sourceNotices(game).map(n => n[locale])} />
    </>
  );
}

/** Liste, Pager und Fußzeilen der Kartenseite; lädt hinter Kopf und Filter (Suspense, Spec TCG-27 Nachtrag). */
async function GameCardList({ ctx, game, locale, shown, cardsTotal }: { ctx: UserContext; game: string; locale: Locale; shown: CatalogState; cardsTotal: number }) {
  const manifest = gameOf(game)!;
  const t = await getTranslations({ locale, namespace: 'catalog' });
  const list = catalogGameCards(ctx, { gameId: game, setId: shown.set, rarity: shown.rarity, sort: shown.sort as GameCardSort, dir: shown.dir, minValue: shown.minValue === undefined ? undefined : shown.minValue * 100, filter: shown.filter, q: shown.q, page: shown.page, locale });
  if (list.total === 0) return <EmptyState icon={SearchX} title={cardsTotal ? t('empty') : t('emptyCards')} body={cardsTotal ? t('emptyBody') : undefined} />;
  const prices = await catalogPriceLines(ctx, game, list.rows.map(r => r.id), locale);
  const corrections = await correctionTargets(ctx, game, 'card', list.rows, locale);
  const histories = await itemHistories(ctx, list.rows.flatMap(r => r.variants.map(v => ({ itemId: r.id, variant: v, kind: 'card' as const }))));
  const historyOf = (id: string, variants: string[]): PriceHistoryData | undefined => {
    for (const v of variants) {
      const history = histories.get(`${id}\t${v}`);
      if (history) return onlyCurrencies(history, prices.currencies);
    }
    return undefined;
  };
  const small = catalogImagePaths(getRuntime().db, list.rows.map(r => ({ id: r.id })), 'small'); const large = catalogImagePaths(getRuntime().db, list.rows.map(r => ({ id: r.id })), 'large');
  const variantName = (id: string) => pick(manifest.variants.find(v => v.id === id)?.names ?? { de: id, en: id }, locale);
  const gameName = pick(manifest.names, locale);
  const href = { pathname: '/catalog/[game]/cards' as const, params: { game } };
  const pageHref = (page: number) => ({ ...href, query: catalogSearch(locale, 'cards', { ...shown, page }) });
  // Spaltenköpfe (Spec TCG-27 §2): „Nummer“ sortiert nach Set und Nummer, „Set“ bleibt Text.
  const head = (sort: CatalogState['sort']) => { const { target, active } = catalogSortTarget(shown, sort); return { href: { ...href, query: catalogSearch(locale, 'cards', target) }, sort: target.sort, dir: target.dir, active }; };
  const from = (list.page - 1) * list.pageSize + 1;
  return (
    <>
      <CatalogCards q={shown.q} caption={t('gameCardsCaption', { game: gameName })} sortHeads={{ number: head('set'), name: head('name'), price: head('value') }} rows={list.rows.map(r => {
        const name = pickName({ en: r.nameEn, de: r.nameDe }, locale);
        const setName = pickName({ en: r.set.nameEn, de: r.set.nameDe }, locale);
        return { wished: r.wished, id: r.id, number: r.number, name, rarity: r.rarity, image: small.src.get(r.id) ?? null, imageLarge: large.src.get(r.id) ?? null, alt: `${name}, ${setName} ${r.number ?? ''}`.trim(),
          variants: r.variants.map(v => ({ label: variantName(v), owned: r.ownedVariants.includes(v) })), owned: r.owned, prices: prices.lines.get(r.id) ?? [],
          addHref: { pathname: '/add' as const, query: { item: r.id } }, history: historyOf(r.id, r.variants), correct: corrections.get(r.id),
          set: { label: `${setName} (${r.set.code})`, href: { pathname: '/catalog/[game]/set/[set]' as const, params: { game, set: setAddress(r.set) } } } };
      })} />
      <Pager from={from} to={from + list.rows.length - 1} total={list.total} prevHref={list.page > 1 ? pageHref(list.page - 1) : null} nextHref={list.page < list.pages ? pageHref(list.page + 1) : null} />
      <ImageFooter notes={imageAttributions(small.sources, locale)} />
      <PriceFooter notes={priceSourceNotes([...prices.notes.map(n => ({ source: n.id, currency: n.currency, priceDay: n.day })), ...historyNotes(list.rows.map(r => historyOf(r.id, r.variants)))])} />
    </>
  );
}
