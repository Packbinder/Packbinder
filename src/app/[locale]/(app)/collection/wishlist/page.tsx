import { BackLink } from '@/components/app/text-link';
import { Heart } from 'lucide-react';
import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { gameOf, pick, pickName } from '@/app/_lib/collection-data';
import { priceSourceNotes } from '@/app/_lib/collection-view';
import { requirePageUser } from '@/app/_lib/session';
import { wishlistFields, wishlistQuery, wishlistSearch } from '@/app/_lib/wishlist-view';
import { Pager } from '@/components/app/entry-list';
import { SelectField } from '@/components/app/form-field';
import { ImageFooter } from '@/components/app/item-image';
import { PageHeader } from '@/components/app/page-header';
import { PriceFooter } from '@/components/app/price-footer';
import { EmptyState } from '@/components/app/states';
import { TextLink } from '@/components/app/text-link';
import { MaybeMoney, CurrencyName } from '@/components/app/value';
import { WishlistList, type WishlistRowView } from '@/components/app/wishlist-list';
import { Button } from '@/components/ui/button';
import { Disclosure } from '@/components/ui/disclosure';
import { FigureAmount } from '@/components/app/figure-amount';
import { CheckInput } from '@/components/ui/radio';
import { wishlistView } from '@/core/collection/wishlist';
import { catalogImagePaths, imageAttributions } from '@/core/images/catalog';
import { accountCurrencies } from '@/core/pricing/currency';
import { wishProductLinks } from '@/core/pricing/link';
import { getRuntime } from '@/core/runtime';
import { getPathname } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';

/**
 * Wunschliste (Spec Wunschliste §1): Karten und Sealed mit aktuellem Preis und Summe je Währung, seitenweise. Filter und Seite stehen in
 * der Adresse; ein fehlender Preis ist nie 0, „N ohne Preis“ steht neben der Summe.
 */
export default async function WishlistPage({ params, searchParams }: { params: Promise<{ locale: Locale }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const ctx = await requirePageUser(locale);
  const t = await getTranslations({ locale, namespace: 'wishlist' });
  const format = await getFormatter({ locale });
  const state = wishlistQuery(await searchParams, locale);
  const view = await wishlistView(ctx, { gameId: state.game || undefined, sort: state.sort, page: state.page, locale, reached: state.reached });
  const currencies = await accountCurrencies(ctx);
  const fields = wishlistFields(locale);
  const small = catalogImagePaths(getRuntime().db, view.rows.map(r => ({ id: r.itemId })), 'small'); const large = catalogImagePaths(getRuntime().db, view.rows.map(r => ({ id: r.itemId })), 'large');
  const links = await wishProductLinks(ctx, view.rows.map(r => r.id));
  const rows: WishlistRowView[] = view.rows.map(r => {
    const manifest = gameOf(r.gameId);
    const variantName = (id: string) => pick(manifest?.variants.find(v => v.id === id)?.names ?? { de: id, en: id }, locale);
    const name = pickName({ en: r.nameEn, de: r.nameDe }, locale);
    const set = r.setCode ? pickName({ en: r.setNameEn ?? r.setCode, de: r.setNameDe }, locale) : null;
    const languages = r.languages?.length ? r.languages : manifest?.languages ?? [];
    return { id: r.id, name, kind: r.kind, detail: [manifest && pick(manifest.names, locale), set, r.number].filter(Boolean).join(' · '), note: r.note,
      image: small.src.get(r.itemId) ?? null, imageLarge: large.src.get(r.itemId) ?? null, alt: set ? `${name}, ${set} ${r.number ?? ''}`.trim() : name,
      variant: r.variant ?? '', variantLabel: r.variant ? variantName(r.variant) : null, language: r.language ?? '', languageLabel: r.language?.toUpperCase() ?? null,
      variants: (r.variants ?? []).map(v => ({ value: v, label: variantName(v) })), languages: languages.map(l => ({ value: l, label: l.toUpperCase() })),
      prices: view.currencies.map(currency => { const price = r.prices[currency]; return { currency, minor: price?.minor ?? null, variant: price && r.variant === null && price.variant ? variantName(price.variant) : null }; }),
      target: r.target, targetCurrencies: [...new Set([...currencies, ...(r.target ? [r.target.currency] : [])])], catalogPrices: view.catalogPrices,
      owned: r.owned, offersHref: links[r.id] ?? null, addHref: { pathname: r.kind === 'card' ? '/add' as const : '/add/sealed' as const, query: { item: r.itemId } } };
  });
  const pageHref = (page: number) => ({ pathname: '/collection/wishlist' as const, query: wishlistSearch(locale, { ...state, page }) });
  const from = (view.page - 1) * view.pageSize + 1;
  const empty = view.total === 0 && !state.game && !state.reached;
  // Am Handy ist der Filter eingeklappt; was gerade gilt, bleibt auf der Kopfzeile lesbar.
  const activeFilters = [state.game && gameOf(state.game) ? pick(gameOf(state.game)!.names, locale) : null,
    state.sort === 'name' ? t('sortName') : state.sort === 'price' ? t('sortPrice') : null, state.reached ? t('filterReached') : null].filter(Boolean);
  return (
    <>
      <BackLink href="/collection">{t('back')}</BackLink>
      <PageHeader quiet={!empty} title={t('title')} description={t('lead')} />
      {empty ? <EmptyState icon={Heart} title={t('emptyTitle')} body={t('emptyBody')} action={<TextLink href="/catalog">{t('toCatalog')}</TextLink>} /> : (
        <>
          <section aria-label={t('totalLabel')} className="mb-4 grid gap-3 py-4">
            {Object.entries(view.totals).map(([currency, total], i) => (
              <div key={currency} className="grid gap-0.5">
                {view.currencies.length > 1 && <CurrencyName currency={currency} />}
                {total.minor === null ? <p className="text-title font-normal"><MaybeMoney minor={total.minor} currency={currency} /></p> : <FigureAmount compact={i > 0}><MaybeMoney minor={total.minor} currency={currency} /></FigureAmount>}
                <p className="text-note text-muted-foreground">
                  {t('totalCounts', { count: view.total })}{total.unpriced > 0 && ` · ${t('unpriced', { count: total.unpriced })}`}
                </p>
              </div>
            ))}
          </section>
          <Disclosure openFromMd className="mb-4" summary={<>{t('filterLabel')}{activeFilters.length > 0 && <span className="font-normal text-muted-foreground">: {activeFilters.join(', ')}</span>}</>}>
          <form action={getPathname({ href: '/collection/wishlist', locale })} method="get" aria-label={t('filterLabel')} className="mt-2 grid grid-cols-2 items-end gap-3 sm:grid-cols-[1fr_1fr_auto] md:mt-0">
            <SelectField id="wishlist-game" label={t('filterGame')} name={fields.names.game} defaultValue={state.game}
              options={[{ value: '', label: t('allGames') }, ...view.games.map(id => ({ value: id, label: gameOf(id) ? pick(gameOf(id)!.names, locale) : id }))]} />
            <SelectField id="wishlist-sort" label={t('sort')} name={fields.names.sort} defaultValue={fields.sorts[state.sort]}
              options={[{ value: fields.sorts.date, label: t('sortDate') }, { value: fields.sorts.name, label: t('sortName') }, { value: fields.sorts.price, label: t('sortPrice') }]} />
            <Button type="submit" variant="secondary" className="col-span-2 h-11 sm:col-span-1">{t('apply')}</Button>
            <label className="col-span-2 flex items-center gap-2 text-small sm:col-span-3">
              <CheckInput name={fields.names.reached} value="1" defaultChecked={state.reached} />
              {t('filterReached')}
            </label>
          </form>
          </Disclosure>
          {rows.length === 0 ? <EmptyState icon={Heart} title={t('emptyFilter')} /> : (
            <>
              <WishlistList rows={rows} caption={t('caption', { count: format.number(view.total) })} />
              <Pager from={from} to={from + rows.length - 1} total={view.total} prevHref={view.page > 1 ? pageHref(view.page - 1) : null} nextHref={view.page < view.pages ? pageHref(view.page + 1) : null} />
              <ImageFooter notes={imageAttributions(small.sources, locale)} />
            </>
          )}
        </>
      )}
      <PriceFooter notes={priceSourceNotes(view.sources)} />
    </>
  );
}
