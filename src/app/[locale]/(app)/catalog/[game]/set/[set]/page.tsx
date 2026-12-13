import { BackLink } from '@/components/app/text-link';
import { SearchX } from 'lucide-react';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound, permanentRedirect } from 'next/navigation';
import { Suspense } from 'react';
import { catalogPriceLines, onlyCurrencies } from '@/app/_lib/catalog-data';
import { historyNotes, priceSourceNotes } from '@/app/_lib/collection-view';
import { catalogFields, catalogQuery, catalogSearch, catalogSortTarget, type CatalogState } from '@/app/_lib/catalog-view';
import { gameOf, pick, pickName } from '@/app/_lib/collection-data';
import { requirePageUser } from '@/app/_lib/session';
import { correctionTargets } from '@/app/_lib/catalog-correction';
import { CatalogCards, CatalogFilter, CatalogListLoading, CostToComplete, CountSwitch, MinValueNote, PartialBadge, Progress } from '@/components/app/catalog-list';
import { accountCurrencies, BASE_CURRENCY } from '@/core/pricing/currency';
import { priceProfile, priceVisibility } from '@/core/pricing/visibility';

import { Pager } from '@/components/app/entry-list';
import { AddMissingToWishlist } from '@/components/app/wishlist-actions';
import { PageHeader } from '@/components/app/page-header';
import { TextLink } from '@/components/app/text-link';
import { EmptyState } from '@/components/app/states';
import { PriceFooter } from '@/components/app/price-footer';
import { sourceNotices } from '@/core/catalog/read';
import { ImageFooter } from '@/components/app/item-image';
import { catalogImagePaths, imageAttributions } from '@/core/images/catalog';
import { getRuntime } from '@/core/runtime';
import type { PriceHistoryData } from '@/components/app/price-history';
import { itemHistories } from '@/core/pricing/visibility';
import { catalogCards, catalogSetStats, resolveCatalogSet, setProgress, type CardSort } from '@/core/catalog/repo/browse';
import type { UserContext } from '@/core/auth/types';
import { getPathname } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';

type Search = Promise<Record<string, string | string[] | undefined>>;

/**
 * Karten eines Sets (Nachtrag Katalog-Ansicht): Adresse über die Set-ID mit Alias-Auflösung; Alias und abweichender Zusatz
 * leiten dauerhaft um, Unbekanntes, falsches oder ausgeschaltetes Spiel ergibt 404. Filter und Seiten stehen in der Adresse.
 */
export default async function CatalogSetPage({ params, searchParams }: { params: Promise<{ locale: Locale; game: string; set: string }>; searchParams: Search }) {
  const { locale, game, set: param } = await params;
  setRequestLocale(locale);
  const ctx = await requirePageUser(locale);
  const manifest = gameOf(game);
  const resolved = manifest ? resolveCatalogSet(ctx, game, param) : null;
  if (!manifest || !resolved) notFound();
  const search = await searchParams;
  const state = catalogQuery(search, locale, 'card');
  const query = catalogSearch(locale, 'card', state);
  if (resolved.redirect) permanentRedirect(getPathname({ href: { pathname: '/catalog/[game]/set/[set]', params: { game, set: resolved.canonical }, query }, locale }));
  const t = await getTranslations({ locale, namespace: 'catalog' });
  const set = resolved.set;
  // Kopf ohne die Liste (sie lädt dahinter): Kartenfortschritt, Fortschritt und Kosten bis vollständig (Spec Set-Fortschritt A2); der
  // Schalter Master-Set stellt Zählung, Kosten und „fehlend“ um.
  const stats = catalogSetStats(ctx, game, set.id);
  const facts = (await setProgress(ctx, { gameId: game, setIds: [set.id] })).get(set.id);
  const setName = pickName({ en: set.nameEn, de: set.nameDe }, locale);
  // Mindestwert (Spec TCG-27 §2b) nur, wenn das Konto fremde Preise sieht (ab Sammler); Beträge in der ersten Kontowährung.
  const currency = (await accountCurrencies(ctx))[0] ?? BASE_CURRENCY; const seesAll = priceVisibility(priceProfile(getRuntime().db)).current === 'all';
  const shown = { ...state, minValue: seesAll ? state.minValue : undefined };
  const href = { pathname: '/catalog/[game]/set/[set]' as const, params: { game, set: resolved.canonical } };
  const stateHref = (patch: Partial<typeof state>) => ({ ...href, query: catalogSearch(locale, 'card', { ...state, page: 1, ...patch }) });
  const count = state.master ? facts?.master ?? { total: 0, owned: 0 } : { total: stats.cards, owned: stats.owned };
  const missing = count.total - count.owned;
  const progress = stats.partial ? t('partial') : count.owned === count.total && count.total > 0 ? t('complete') : null;
  const countLabel = state.master ? t('masterProgress', count) : t('cardProgress', count);
  const costs = !facts ? null : 'hint' in facts.costs ? 'needs-collector' as const : state.master ? facts.costs.master : facts.costs.cards;
  return (
    <>
      <BackLink href={{ pathname: '/catalog/[game]', params: { game } }}>{t('backToGame', { game: pick(manifest.names, locale) })}</BackLink>
      <PageHeader title={t('setTitle', { set: setName, code: set.code })} description={
        <span className="grid gap-2">
          <Progress owned={count.owned} total={count.total} label={[countLabel, progress && !stats.partial ? progress : ''].filter(Boolean).join(' · ')} className="min-w-56" />
          <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-note">
            {!state.master && facts && facts.master.total > 0 && <span className="tabular-nums">{t('masterProgress', facts.master)}</span>}
            {missing > 0 && (
              <TextLink underlined href={stateHref({ filter: 'missing' })}>
                {state.master ? t('missingVariants', { count: missing }) : t('missingCards', { count: missing })}
              </TextLink>
            )}
            {costs && <CostToComplete costs={costs} />}
          </span>
          {missing > 0 && <AddMissingToWishlist gameId={game} setId={set.id} master={state.master} />}
          {stats.partial && <span><PartialBadge /></span>}
        </span>} />
      <CountSwitch master={state.master} cardsHref={stateHref({ master: false })} masterHref={stateHref({ master: true })} />
      <CatalogFilter action={getPathname({ href, locale })} kind="card" fields={catalogFields(locale)} state={shown} minValueCurrency={seesAll ? currency : undefined} />
      {shown.minValue !== undefined && <MinValueNote kind="cards" value={shown.minValue} currency={currency} removeHref={stateHref({ minValue: undefined })} />}
      {state.q && <p className="mb-3 text-small text-muted-foreground" role="status">{t('match', { q: state.q })}</p>}
      <Suspense key={JSON.stringify(catalogSearch(locale, 'card', shown))} fallback={<CatalogListLoading />}>
        <SetCardList ctx={ctx} game={game} setId={set.id} canonical={resolved.canonical} setName={setName} locale={locale} shown={shown} setCards={stats.cards}
          costSources={costs && costs !== 'needs-collector' ? Object.values(costs).flatMap(c => c.sources) : []} />
      </Suspense>
      <ImageFooter notes={sourceNotices(game).map(n => n[locale])} />
    </>
  );
}

/** Liste, Pager und Fußzeilen der Set-Seite; lädt hinter Kopf und Filter (Suspense, Spec TCG-27 Nachtrag). */
async function SetCardList({ ctx, game, setId, canonical, setName, locale, shown, setCards, costSources }: { ctx: UserContext; game: string; setId: string; canonical: string; setName: string; locale: Locale;
  shown: CatalogState; setCards: number; costSources: { source: string; currency: string; priceDay: string | null }[] }) {
  const manifest = gameOf(game)!;
  const t = await getTranslations({ locale, namespace: 'catalog' });
  const list = catalogCards(ctx, { gameId: game, setId, sort: shown.sort as CardSort, dir: shown.dir, minValue: shown.minValue === undefined ? undefined : shown.minValue * 100, filter: shown.filter, master: shown.master, q: shown.q, page: shown.page, locale });
  const prices = await catalogPriceLines(ctx, game, list.rows.map(r => r.id), locale);
  const corrections = await correctionTargets(ctx, game, 'card', list.rows, locale);
  // Verlauf nur für eigene Kombinationen (Kern entscheidet): jede Variante der Seite, Schlüssel wie in itemHistories.
  const histories = await itemHistories(ctx, list.rows.flatMap(r => r.variants.map(v => ({ itemId: r.id, variant: v, kind: 'card' as const }))));
  const historyOf = (id: string, variants: string[]): PriceHistoryData | undefined => {
    for (const v of variants) {
      const history = histories.get(`${id}\t${v}`);
      if (history) return onlyCurrencies(history, prices.currencies);
    }
    return undefined;
  };
  // Bilder (Spec Bilder B3): klein in der Liste, groß im Detail; Nennung der Quellen in der Fußzeile.
  const small = catalogImagePaths(getRuntime().db, list.rows.map(r => ({ id: r.id })), 'small'); const large = catalogImagePaths(getRuntime().db, list.rows.map(r => ({ id: r.id })), 'large');
  const variantName = (id: string) => pick(manifest.variants.find(v => v.id === id)?.names ?? { de: id, en: id }, locale);
  const href = { pathname: '/catalog/[game]/set/[set]' as const, params: { game, set: canonical } };
  const pageHref = (page: number) => ({ ...href, query: catalogSearch(locale, 'card', { ...shown, page }) });
  const head = (sort: CatalogState['sort']) => { const { target, active } = catalogSortTarget(shown, sort); return { href: { ...href, query: catalogSearch(locale, 'card', target) }, sort: target.sort, dir: target.dir, active }; };
  const from = (list.page - 1) * list.pageSize + 1;
  return (
    <>
      {list.total === 0 ? <EmptyState icon={SearchX} title={setCards ? t('empty') : t('emptySet')} body={setCards ? t('emptyBody') : undefined} /> : (
        <>
          <CatalogCards q={shown.q} caption={t('cardsCaption', { set: setName })} sortHeads={{ number: head('number'), name: head('name'), price: head('value') }} rows={list.rows.map(r => {
            const name = pickName({ en: r.nameEn, de: r.nameDe }, locale);
            return { wished: r.wished, id: r.id, number: r.number, name, rarity: r.rarity, image: small.src.get(r.id) ?? null, imageLarge: large.src.get(r.id) ?? null, alt: `${name}, ${setName} ${r.number ?? ''}`.trim(), variants: r.variants.map(v => ({ label: variantName(v), owned: r.ownedVariants.includes(v) })), owned: r.owned, prices: prices.lines.get(r.id) ?? [],
              addHref: { pathname: '/add' as const, query: { item: r.id } }, history: historyOf(r.id, r.variants), correct: corrections.get(r.id) };
          })} />
          <Pager from={from} to={from + list.rows.length - 1} total={list.total} prevHref={list.page > 1 ? pageHref(list.page - 1) : null} nextHref={list.page < list.pages ? pageHref(list.page + 1) : null} />
          <ImageFooter notes={imageAttributions(small.sources, locale)} />
        </>
      )}
      {/* Auch bei leerem Filterergebnis: die Kosten bis vollständig oben haben Quellen (Spec Preise §7.7b). */}
      <PriceFooter notes={priceSourceNotes([...prices.notes.map(n => ({ source: n.id, currency: n.currency, priceDay: n.day })), ...historyNotes(list.rows.map(r => historyOf(r.id, r.variants))), ...costSources])} />
    </>
  );
}
