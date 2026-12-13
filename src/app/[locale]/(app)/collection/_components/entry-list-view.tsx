import { SearchX } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { deleteEntryAction, deletePhotoAction, releaseOwnProductAction, requestPhotoReleaseAction, updateEntryAction, arriveEntryAction } from '@/app/_lib/collection-actions';
import { ownPhotoReleases } from '@/core/images/shared';
import { photoPaths } from '@/core/collection/photos';
import { openingSearchAction, openingViewAction, previewOpeningAction, openEntryAction, addOpeningContentAction, resetOpeningAction, openingNamesAction } from '@/app/_lib/opening-actions';
import { filterGames, gameOf, pick, pickName, today } from '@/app/_lib/collection-data';
import { onlyCurrencies } from '@/app/_lib/catalog-data';
import { catalogSearch } from '@/app/_lib/catalog-view';
import { setProgress, type SetProgress } from '@/core/catalog/repo/browse';
import { setAddress } from '@/core/catalog/set-address';
import { currencyTotals, historyNotes, priceSourceNotes, toTotals } from '@/app/_lib/collection-view';
import type { Totals } from '@/components/app/value';
import { PriceFooter } from '@/components/app/price-footer';
import { ImageFooter } from '@/components/app/item-image';
import { catalogImagePaths, imageAttributions } from '@/core/images/catalog';
import { requirePageUser } from '@/app/_lib/session';
import { ArchiveLink, NothingYet } from '@/components/app/collection-states';
import { EntryActions } from '@/components/app/entry-actions';
import { OpeningDialog, type OpeningScopedActions } from '@/components/app/opening-dialog';
import { OpeningPanel } from '@/components/app/opening-view';
import { CardList, Pager, SealedList, SetGroup, type CardRow, type SealedRow, type SetHeadData } from '@/components/app/entry-list';
import { FilterBar } from '@/components/app/filter-bar';
import { ARCHIVE_PARAM, listView } from '@/components/app/archive-view';
import type { SaleScopedActions } from '@/components/app/sale-dialogs';
import { sellEntryAction, unsellEntryAction, updateSaleAction } from '@/app/_lib/sale-actions';
import { PageHeader } from '@/components/app/page-header';
import { EmptyState } from '@/components/app/states';
import { AfterDiscount, AsOf, notableOf, PriceNotice, TotalsHero, ValueHints } from '@/components/app/value';
import { listFolders } from '@/core/collection/commands';
import { entryCounts, entrySets, listEntryRows, ENTRY_SORTS, type EntryRow, type EntrySort } from '@/core/collection/repo/list';
import { entryProductLinks } from '@/core/pricing/link';
import { historyForLanguage, itemHistories } from '@/core/pricing/visibility';
import type { PriceHistoryData } from '@/components/app/price-history';
import { getRuntime } from '@/core/runtime';
import { accountCurrencies } from '@/core/pricing/currency';
import type { Locale } from '@/i18n/routing';

export type ListSearch = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';

/** Leere Summen fürs Archiv (Spec Öffnen §1): geöffnete und verkaufte Posten zählen nicht in Wert oder Einstand. */
const emptySummary = (currencies: readonly string[]): Totals[] => currencies.map(c => toTotals(undefined, c));

/** Karten oder Produkte, gesamt oder auf ein Spiel begrenzt (Spec §8.4); 50 je Seite, Wert und Differenz aus dem Kern. */
export async function EntryListView({ locale, kind, game, searchParams }: { locale: Locale; kind: 'card' | 'sealed'; game?: string; searchParams: ListSearch }) {
  const ctx = await requirePageUser(locale);
  const manifest = game ? gameOf(game) : null;
  if (game && (!manifest || (kind === 'card' && manifest.kind !== 'full'))) notFound();
  const search = await searchParams;
  const t = await getTranslations({ locale, namespace: 'collection' });
  const tcat = await getTranslations({ locale, namespace: 'category' });
  const tv = await getTranslations({ locale, namespace: 'value' });
  const folders = await listFolders(ctx);
  const folderParam = one(search.folder);
  const folderId = folderParam === 'none' ? null : folders.some(f => f.id === folderParam) ? folderParam : undefined;
  // Archiv statt aktiver Posten (Spec Öffnen §5): Anzeige-Parameter `archiv`, der Kern fragt über `archive` ab; `verkauft` bzw. `geoeffnet`
  // zeigt nur diese (Spec Verkaufen §2).
  const view = listView(one(search.archiv));
  const archive = view !== 'active';
  const archiveStatus = view === 'opened' || view === 'sold' || view === 'ordered' ? view : undefined;
  // Sprung „aus Öffnung“ (Nachbesserung PR #59): genau diese Öffnung im Archiv.
  const only = one(search.posten) || undefined;
  // „Nur gegradet“ (Spec Grading §3), nur bei Karten.
  const graded = kind === 'card' && one(search.gegradet) === '1';
  const sort = (ENTRY_SORTS as readonly string[]).includes(one(search.sort)) ? one(search.sort) as EntrySort : 'value';
  // Je Kontowährung ein Wert; sortiert wird nach der ersten (Plan Preise T4.7a).
  const currencies = await accountCurrencies(ctx);
  // Set-Filter (Spec Karten §1): nur bei aktiven Karten, nur Sets mit eigenen Posten; ein fremdes Set in der Adresse gilt als kein Filter.
  const sets = kind === 'card' && !archive ? await entrySets(ctx, { kind, gameId: game, folderId }) : [];
  const setId = sets.some(s => s.id === one(search.set)) ? one(search.set) : undefined;
  const [list, counts] = await Promise.all([
    listEntryRows(ctx, { kind, gameId: game, folderId, sort, page: Number(one(search.page)) || 1, locale, currencies, archive, archiveStatus, entryId: only, graded, setId }),
    entryCounts(ctx),
  ]);
  const links = await entryProductLinks(ctx, list.rows.map(r => r.id));
  // „Nach Set“ (Spec Set-Fortschritt A2): Karten der Seite je Set mit Kopf; Fortschritt und Kosten je Spiel aus dem Katalog-Kern.
  const bySet = kind === 'card' && sort === 'set' && !archive;
  const progress = new Map<string, SetProgress>();
  if (bySet) {
    for (const gameId of new Set(list.rows.filter(r => r.set && r.gameEnabled).map(r => r.gameId))) {
      const setIds = list.rows.filter(r => r.gameId === gameId && r.set).map(r => r.set!.id);
      for (const [id, p] of await setProgress(ctx, { gameId, setIds, currencies })) progress.set(id, p);
    }
  }
  // Verlauf je (Objekt, Variante) der Seite: der Kern entscheidet über die Sichtbarkeit; Posten ohne Verlauf zeigen keinen.
  const histories = await itemHistories(ctx, list.rows.filter(r => r.itemId).map(r => ({ itemId: r.itemId!, variant: r.variant, kind: r.kind })));
  const historyOf = (r: EntryRow): PriceHistoryData | undefined => {
    if (!r.itemId) return undefined;
    const history = r.kind === 'card' && r.variant ? histories.get(`${r.itemId}\t${r.variant}`) : histories.get(r.itemId);
    // Nur Reihen in Kontowährungen und zur Sprache des Postens (USD nur Englisch, Spec Preise §7.3).
    return onlyCurrencies(historyForLanguage(history, r.language), currencies);
  };
  const parts = archive ? emptySummary(currencies) : currencyTotals(list.value, currencies, s => s.total, today());
  const totals = parts[0];
  // Fußzeile: Quellen der Werte, Verläufe und Kosten bis vollständig dieser Seite (Spec Preise §7.7b); Datenstand oben nur, wenn er auffällt.
  const notes = priceSourceNotes([
    ...list.rows.flatMap(r => r.values.filter(v => v.basis === 'market').map(v => ({ source: v.source, currency: v.currency, priceDay: v.priceDay }))),
    ...historyNotes(list.rows.map(historyOf)),
    ...[...progress.values()].flatMap(p => ('hint' in p.costs ? [] : Object.values(p.costs.cards).flatMap(c => c.sources))),
  ]);
  // Bilder (Spec Bilder B3): Katalogbild in der Sprache des Postens, klein in der Liste und groß im Detail.
  const imageRequests = list.rows.filter(r => r.itemId).map(r => ({ id: r.itemId!, language: r.language }));
  const small = catalogImagePaths(getRuntime().db, imageRequests, 'small'); const large = catalogImagePaths(getRuntime().db, imageRequests, 'large');
  // Eigenes Foto geht vor (Spec Bilder B4), sonst das Katalogbild.
  const photos = photoPaths(ctx, list.rows.map(r => r.id)); const releases = ownPhotoReleases(ctx);
  const imageOf = (r: EntryRow) => photos.has(r.id) ? { image: photos.get(r.id)!, imageLarge: photos.get(r.id)! }
    : r.itemId ? { image: small.src.get(`${r.itemId}\t${r.language}`) ?? null, imageLarge: large.src.get(`${r.itemId}\t${r.language}`) ?? null } : {};
  const title = kind === 'card' ? t('cards') : t('sealed');
  const openingActions = (): OpeningScopedActions => ({
    open: openEntryAction, preview: previewOpeningAction, addContent: addOpeningContentAction,
    reset: resetOpeningAction, view: openingViewAction, names: openingNamesAction, search: openingSearchAction,
  });
  const tz = getRuntime().config.timezone;
  const saleActions = (): SaleScopedActions => ({ sell: sellEntryAction, update: updateSaleAction, unsell: unsellEntryAction });
  const gameName = manifest ? pick(manifest.names, locale) : null;
  const pathname = kind === 'card' ? '/collection/cards' as const : '/collection/sealed' as const;
  const gamePath = kind === 'card' ? '/collection/[game]/cards' as const : '/collection/[game]/sealed' as const;
  const query = { ...(folderParam && folderId !== undefined ? { folder: folderParam } : {}), ...(sort !== 'value' ? { sort } : {}), ...(archive ? { archiv: ARCHIVE_PARAM[view as keyof typeof ARCHIVE_PARAM] } : {}), ...(graded ? { gegradet: '1' } : {}), ...(setId ? { set: setId } : {}) };
  const pageHref = (page: number) => (game ? { pathname: gamePath, params: { game }, query: { ...query, page: String(page) } } : { pathname, query: { ...query, page: String(page) } });
  const folderOptions = folders.map(f => ({ id: f.id, name: f.name }));

  const common = (r: EntryRow) => ({
    id: r.id, game: pick(r.gameName, locale), language: r.language.toUpperCase(), quantity: r.quantity,
    values: r.values.map(v => ({ currency: v.currency, basis: v.basis, valueMinor: v.valueMinor, differenceMinor: v.differenceMinor, held: v.held, rawMinor: v.rawMinor, countedMinor: v.countedMinor, discount: v.discount })),
    costMinor: r.costMinor, purchaseCurrency: r.purchaseCurrency, disabled: !r.gameEnabled, gift: r.purchaseMinor === 0,
    retired: r.retired, offersHref: links[r.id] ?? null, history: historyOf(r), ...imageOf(r),
    actions: <EntryActions sale={{ actions: saleActions(), timezone: tz, status: r.status, data: r.sale && { date: r.statusAt, priceMinor: r.sale.priceMinor, currency: r.sale.currency, feesMinor: r.sale.feesMinor, platform: r.sale.platform } }}
      arrive={arriveEntryAction} update={updateEntryAction} remove={deleteEntryAction} release={releaseOwnProductAction} photo={{ has: photos.has(r.id), remove: deletePhotoAction, ...(r.itemId && r.status !== 'ordered' ? { release: { pending: releases.has(r.itemId), action: requestPhotoReleaseAction } } : {}) }} folders={folderOptions} entry={{
      id: r.id, name: pickName(r.name, locale), kind: r.kind, quantity: r.quantity, language: r.language, condition: r.condition, variant: r.variant,
      purchaseMinor: r.purchaseMinor, purchaseCurrency: r.purchaseCurrency, currencies, purchaseDate: r.purchaseDate, folderId: r.folderId, note: r.note, languages: r.languages,
      variants: r.variants.map(v => ({ id: v.id, label: pick(v.names, locale) })), ownProductId: r.ownProductId, reviewHeld: r.reviewHeld,
      gradeCompany: r.grade?.company ?? null, gradeLabel: r.grade?.label ?? null, gradeCert: r.grade?.cert ?? null,
    }} />,
    /** Herkunft „aus Öffnung: …“ (Spec Öffnen §5), unten in der Tabelle und am Tile. */
    origin: r.openedFrom ? { name: pickName(r.openedFrom.name, locale), statusAt: r.openedFrom.statusAt,
      href: { pathname: '/collection/sealed' as const, query: { archiv: '1', posten: r.openedFrom.id } } } : null,
    status: r.status, statusAt: r.statusAt, grade: r.grade,
    sale: r.sale && { date: r.statusAt, platform: r.sale.platform, currency: r.sale.currency, revenueMinor: r.sale.revenueMinor, costMinor: r.sale.costMinor, profitMinor: r.sale.profitMinor },
  });
  const setName = (r: EntryRow) => (r.set ? (locale === 'de' ? r.set.nameDe ?? r.set.nameEn : r.set.nameEn) : '');
  const cardRows: CardRow[] = kind === 'card' ? list.rows.map(r => ({ ...common(r), name: pickName(r.name, locale), set: setName(r), setCode: r.set?.code ?? '',
    number: r.number ?? '', alt: `${pickName(r.name, locale)}, ${setName(r)} ${r.number ?? ''}`.trim(), variant: r.variantName ? pick(r.variantName, locale) : r.variant ?? '', condition: r.condition })) : [];
  const sealedRows: SealedRow[] = kind === 'sealed' ? list.rows.map(r => ({ ...common(r), name: pickName(r.name, locale),
    category: r.category && tcat.has(r.category as 'other') ? tcat(r.category as 'other') : r.category ?? '', categoryId: r.category, set: setName(r),
    condition: r.condition === 'damaged' ? 'damaged' : 'sealed', own: r.own,
    /** Am aktiven Sealed-Posten „Öffnen“ (Spec Öffnen §5), am geöffneten das Inhalts-Panel. */
    opening: r.status === 'active'
      ? <OpeningDialog iconOnly entryId={r.id} game={r.gameId} quantity={r.quantity} actions={openingActions()} language={r.language} currency={r.purchaseCurrency} timezone={tz} triggerLabel={t('openTitle')} variant="outline" />
      : r.status === 'opened'
        ? <OpeningPanel openingId={r.id} gameId={r.gameId} actions={openingActions()} language={r.language} locale={locale} timezone={tz} />
        : null })) : [];
  const caption = t('listCaption', { kind: title, sort: t(`sort${sort[0].toUpperCase()}${sort.slice(1)}` as 'sortValue') });
  // Gruppen in der Reihenfolge der Seite; eine Gruppe kann auf der nächsten Seite weitergehen und bekommt dort wieder ihren Kopf.
  const groups: { head: SetHeadData; rows: CardRow[] }[] = [];
  if (bySet) list.rows.forEach((r, i) => {
    const key = r.set?.id ?? '';
    let group = groups.at(-1);
    if (!group || group.head.id !== (key || 'none')) {
      const p = r.set ? progress.get(r.set.id) : undefined;
      group = { rows: [], head: { id: key || 'none', title: r.set ? `${setName(r)} (${r.set.code})` : t('noSet'),
        totals: currencyTotals(list.value, currencies, s => s.bySet[key], today()),
        progress: p ? { cards: p.cards, master: p.master } : null,
        costs: !p ? null : 'hint' in p.costs ? 'needs-collector' : p.costs.cards,
        missingHref: r.set && p ? { pathname: '/catalog/[game]/set/[set]' as const, params: { game: r.gameId, set: setAddress(r.set) },
          query: catalogSearch(locale, 'card', { page: 1, filter: 'missing', sort: 'number', dir: 'asc', q: '', master: false }) } : null } };
      groups.push(group);
    }
    group.rows.push(cardRows[i]);
  });
  const from = (list.page - 1) * list.pageSize + 1;

  // Kopf mit der Summe der Liste (Richtung, Regel 1): nur über aktiven Posten; Archiv und leere Listen behalten den Seitentitel.
  const head = !archive && list.total > 0;
  return (
    <>
      <PageHeader quiet={head} title={gameName ? (kind === 'card' ? t('gameViewCards', { game: gameName }) : t('gameViewSealed', { game: gameName })) : title}
        description={!head && <AsOf day={notableOf(parts)} />} />
      {head && (
        <div className="mb-6 grid gap-3">
          <div className="grid gap-10">{parts.map((part, i) => <TotalsHero compact={i > 0} key={part.currency} total={part} named={parts.length > 1} title={tv('value')} />)}</div>
          {(setId || graded) && <p className="max-w-prose text-small text-muted-foreground">{t(graded ? 'filterTotals' : 'setFilterTotals')}</p>}
          {list.value.valueRulesOn && <AfterDiscount />}
        </div>
      )}
      <FilterBar games={filterGames(locale, kind)} folders={folderOptions} game={game ?? null} folder={folderId === undefined ? '' : folderParam} sort={sort}
        view={view} paths={{ all: pathname, game: gamePath }} setSort={kind === 'card'} gradedFilter={kind === 'card'} graded={graded}
        sets={sets.map(s => ({ id: s.id, name: `${pickName({ en: s.nameEn, de: s.nameDe }, locale)} (${s.code})` }))} set={setId ?? ''} />
      {/* Archiv unabhängig von aktiven Posten (Nachbesserung PR #59): ohne aktive Posten bleibt eine Öffnung erreichbar. */}
      {!archive && counts.total === 0 ? (
        <>
          <NothingYet kinds={[kind]} game={game} />
          {counts.archived.opened + counts.archived.sold > 0 && <ArchiveLink game={game} kind={kind} label={t('archiveLink')} />}
        </>
      ) : list.total === 0 ? <EmptyState icon={SearchX} title={t('emptyFilteredTitle')} /> : (
        <>
          {archive ? <p className="mb-3 text-small text-muted-foreground">{view === 'ordered' ? t('orderedNotice') : t('archiveNotice', { opened: counts.archived.opened, sold: counts.archived.sold })}</p>
            // Summen und Hinweise folgen dem Set-Filter nicht (Spec Karten §1); das steht dann dabei.
            : null}
          {bySet ? groups.map(g => <SetGroup key={g.head.id} head={g.head}><CardList rows={g.rows} caption={t('setCaption', { set: g.head.title })} /></SetGroup>)
            : kind === 'card' ? <CardList rows={cardRows} caption={caption} /> : <SealedList rows={sealedRows} caption={caption} />}
          <Pager from={from} to={from + list.rows.length - 1} total={list.total}
            prevHref={list.page > 1 ? pageHref(list.page - 1) : null} nextHref={list.page < list.pages ? pageHref(list.page + 1) : null} />
          {/* Erläuterungen zur Summe stehen als Fußnoten unter der Liste (Richtung, Regeln 6 und 8): Am Kopf sagen Datenstand und
              Zusammensetzung dasselbe in Kurzform, und der erste Posten bleibt am Handy ohne Scrollen zu sehen. */}
          {!archive && (
            <div className="mt-8 grid gap-3">
              <PriceNotice totals={parts} className="mb-0" />
              <ValueHints totals={totals} />
            </div>
          )}
        </>
      )}
      <ImageFooter notes={imageAttributions(small.sources, locale)} />
      <PriceFooter notes={notes} discounted={!archive && !!list.value.valueRulesOn} />
    </>
  );
}
