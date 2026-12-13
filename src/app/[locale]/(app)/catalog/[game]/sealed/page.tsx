import { SearchX } from 'lucide-react';
import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { catalogPriceLines, onlyCurrencies } from '@/app/_lib/catalog-data';
import { historyNotes, priceSourceNotes } from '@/app/_lib/collection-view';
import { CATALOG_NO_SET, catalogFields, catalogQuery, catalogSearch, catalogSortTarget, type CatalogState } from '@/app/_lib/catalog-view';
import { gameOf, pick, pickName } from '@/app/_lib/collection-data';
import { requirePageUser } from '@/app/_lib/session';
import { correctionTargets } from '@/app/_lib/catalog-correction';
import { CatalogFilter, CatalogListLoading, CatalogProducts, CatalogTabs, MinValueNote, Progress } from '@/components/app/catalog-list';
import { accountCurrencies, BASE_CURRENCY } from '@/core/pricing/currency';
import { priceProfile, priceVisibility } from '@/core/pricing/visibility';

import { Pager } from '@/components/app/entry-list';
import { PageHeader } from '@/components/app/page-header';
import { EmptyState } from '@/components/app/states';
import { PriceFooter } from '@/components/app/price-footer';
import { sourceNotices } from '@/core/catalog/read';
import { ImageFooter } from '@/components/app/item-image';
import { Card } from '@/components/ui/card';
import { catalogImagePaths, imageAttributions } from '@/core/images/catalog';
import { getRuntime } from '@/core/runtime';
import type { PriceHistoryData } from '@/components/app/price-history';
import { itemHistories } from '@/core/pricing/visibility';
import { catalogGames, catalogProductCategories, catalogProductSets, catalogProducts, type ProductSort } from '@/core/catalog/repo/browse';
import type { UserContext } from '@/core/auth/types';
import { getPathname } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';

type Search = Promise<Record<string, string | string[] | undefined>>;

/** Sealed-Produkte eines Spiels (Nachtrag Katalog-Ansicht): neueste zuerst, „Datum unbekannt“ am Ende; reine Sealed-Spiele mit Fortschritt je Kategorie; Filter nach Art und Set (Spec Katalog-Filter §2). */
export default async function CatalogProductsPage({ params, searchParams }: { params: Promise<{ locale: Locale; game: string }>; searchParams: Search }) {
  const { locale, game } = await params;
  setRequestLocale(locale);
  const ctx = await requirePageUser(locale);
  const tile = catalogGames(ctx, game).find(g => g.id === game);
  const manifest = gameOf(game);
  if (!tile || !manifest) notFound();
  const t = await getTranslations({ locale, namespace: 'catalog' });
  const tcat = await getTranslations({ locale, namespace: 'category' });
  const state = catalogQuery(await searchParams, locale, 'sealed');
  // Nur Sets mit Produkten dieses Spiels; „Ohne Set“ nur, wenn das Spiel Sets hat und es solche Produkte gibt. Alles andere gilt als kein Filter.
  const productSets = catalogProductSets(ctx, game);
  const noSet = state.set === CATALOG_NO_SET && productSets.sets.length > 0 && productSets.withoutSet;
  const setId = productSets.sets.some(s => s.id === state.set) ? state.set : undefined;
  // Fortschritt je Kategorie für Kopf und Filter ohne die Liste (Kopf und Filter erscheinen vor ihr).
  const categories = catalogProductCategories(ctx, game);
  const category = (c: string | null) => (c && tcat.has(c as 'other') ? tcat(c as 'other') : c ?? '');
  const href = { pathname: '/catalog/[game]/sealed' as const, params: { game } };
  // Mindestwert (Spec TCG-27 §2b) nur, wenn das Konto fremde Preise sieht (ab Sammler); Beträge in der ersten Kontowährung.
  const currency = (await accountCurrencies(ctx))[0] ?? BASE_CURRENCY; const seesAll = priceVisibility(priceProfile(getRuntime().db)).current === 'all';
  const shown = { ...state, set: noSet ? CATALOG_NO_SET : setId, category: categories.some(c => c.category === state.category) ? state.category : undefined, minValue: seesAll ? state.minValue : undefined };
  const gameName = pick(manifest.names, locale);
  const sealedOnly = tile.kind === 'sealed';
  const setOptions = productSets.sets.length ? [...(productSets.withoutSet ? [{ value: CATALOG_NO_SET, label: t('noSet') }] : []),
    ...productSets.sets.map(s => ({ value: s.id, label: `${pickName({ en: s.nameEn, de: s.nameDe }, locale)} (${s.code})` }))] : undefined;
  const categoryOptions = categories.flatMap(c => (c.category === null ? [] : [{ value: c.category, label: category(c.category) }])).sort((a, b) => a.label.localeCompare(b.label, locale));
  return (
    <>
      <PageHeader title={t('gameTitle', { game: gameName })} description={<Progress owned={tile.ownedProducts} total={tile.products} label={t('productProgress', { owned: tile.ownedProducts, total: tile.products })} className="min-w-56" />} />
      {!sealedOnly && <CatalogTabs game={game} active="products" cards={tile.cards.total > 0} products />}
      {sealedOnly && categories.length > 0 && (
        <ul aria-label={t('categoriesLabel')} className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {categories.map(c => (
            <Card as="li" key={c.category ?? ''} className="grid gap-1 rounded-lg p-5">
              <span className="text-small font-normal">{category(c.category)}</span>
              <Progress owned={c.owned} total={c.total} label={t('productProgress', { owned: c.owned, total: c.total })} />
            </Card>
          ))}
        </ul>
      )}
      <CatalogFilter action={getPathname({ href, locale })} kind="sealed" fields={catalogFields(locale)} state={shown} sets={setOptions} categories={categoryOptions} minValueCurrency={seesAll ? currency : undefined} />
      {shown.minValue !== undefined && <MinValueNote kind="products" value={shown.minValue} currency={currency} removeHref={{ ...href, query: catalogSearch(locale, 'sealed', { ...shown, page: 1, minValue: undefined }) }} />}
      {state.q && <p className="mb-3 text-small text-muted-foreground" role="status">{t('match', { q: state.q })}</p>}
      <Suspense key={JSON.stringify(catalogSearch(locale, 'sealed', shown))} fallback={<CatalogListLoading />}>
        <ProductList ctx={ctx} game={game} locale={locale} shown={shown} noSet={noSet} productsTotal={tile.products} />
      </Suspense>
      <ImageFooter notes={sourceNotices(game).map(n => n[locale])} />
    </>
  );
}

/** Liste, Pager und Fußzeilen der Produktseite; lädt hinter Kopf und Filter (Suspense, Spec TCG-27 Nachtrag). */
async function ProductList({ ctx, game, locale, shown, noSet, productsTotal }: { ctx: UserContext; game: string; locale: Locale; shown: CatalogState; noSet: boolean; productsTotal: number }) {
  const manifest = gameOf(game)!;
  const t = await getTranslations({ locale, namespace: 'catalog' });
  const tcat = await getTranslations({ locale, namespace: 'category' });
  const format = await getFormatter({ locale });
  const list = catalogProducts(ctx, { gameId: game, setId: noSet ? null : shown.set, category: shown.category, sort: shown.sort as ProductSort, dir: shown.dir, minValue: shown.minValue === undefined ? undefined : shown.minValue * 100, filter: shown.filter, q: shown.q, page: shown.page, locale });
  if (list.total === 0) return <EmptyState icon={SearchX} title={productsTotal ? t('empty') : t('emptyProducts')} body={productsTotal ? t('emptyBody') : undefined} />;
  const prices = await catalogPriceLines(ctx, game, list.rows.map(r => r.id), locale);
  const corrections = await correctionTargets(ctx, game, 'sealed', list.rows, locale);
  const histories = await itemHistories(ctx, list.rows.map(r => ({ itemId: r.id, variant: null, kind: 'sealed' as const })));
  const historyOf = (id: string): PriceHistoryData | undefined => onlyCurrencies(histories.get(id), prices.currencies);
  const gameName = pick(manifest.names, locale);
  // Bilder (Spec Bilder B3/B1d): klein in der Liste, groß im Detail; Nennung der Quellen in der Fußzeile.
  const small = catalogImagePaths(getRuntime().db, list.rows.map(r => ({ id: r.id })), 'small'); const large = catalogImagePaths(getRuntime().db, list.rows.map(r => ({ id: r.id })), 'large');
  const category = (c: string | null) => (c && tcat.has(c as 'other') ? tcat(c as 'other') : c ?? '');
  const href = { pathname: '/catalog/[game]/sealed' as const, params: { game } };
  const pageHref = (page: number) => ({ ...href, query: catalogSearch(locale, 'sealed', { ...shown, page }) });
  const head = (sort: CatalogState['sort']) => { const { target, active } = catalogSortTarget(shown, sort); return { href: { ...href, query: catalogSearch(locale, 'sealed', target) }, sort: target.sort, dir: target.dir, active }; };
  const from = (list.page - 1) * list.pageSize + 1;
  const date = (d: string | null) => (d ? format.dateTime(new Date(`${d.slice(0, 10)}T12:00:00Z`), { dateStyle: 'medium' }) : null);
  return (
    <>
      <CatalogProducts q={shown.q} caption={t('productsCaption', { game: gameName })} sortHeads={{ name: head('name'), date: head('date'), price: head('value') }} rows={list.rows.map(r => ({ wished: r.wished,
        id: r.id, name: pickName({ en: r.nameEn, de: r.nameDe }, locale), category: category(r.category), categoryId: r.category,
        image: small.src.get(r.id) ?? null, imageLarge: large.src.get(r.id) ?? null,
        set: r.set ? pickName({ en: r.set.nameEn, de: r.set.nameDe }, locale) : '', language: [r.languages?.map(l => l.toUpperCase()).join(' '), r.editionNote].filter(Boolean).join(', '),
        date: date(r.releaseDate), owned: r.owned, prices: prices.lines.get(r.id) ?? [], addHref: { pathname: '/add/sealed' as const, query: { item: r.id } },
        history: historyOf(r.id), correct: corrections.get(r.id),
      }))} />
      <Pager from={from} to={from + list.rows.length - 1} total={list.total} prevHref={list.page > 1 ? pageHref(list.page - 1) : null} nextHref={list.page < list.pages ? pageHref(list.page + 1) : null} />
      <ImageFooter notes={imageAttributions(small.sources, locale)} />
      <PriceFooter notes={priceSourceNotes([...prices.notes.map(n => ({ source: n.id, currency: n.currency, priceDay: n.day })), ...historyNotes(list.rows.map(r => historyOf(r.id)))])} />
    </>
  );
}
