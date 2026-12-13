import { Check, Plus } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import type { ComponentProps, ReactNode } from 'react';
import { CATALOG_MIN_VALUES, CATALOG_NO_SET, highlight, type CatalogSortOption } from '@/app/_lib/catalog-view';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Disclosure } from '@/components/ui/disclosure';
import { Input } from '@/components/ui/input';
import { SearchSelect } from '@/components/ui/search-select';
import { TableCard, Tile, TileList } from '@/components/ui/responsive-list';
import { TableBody, TableCell, TableDetailRow, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Link } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { Field, SelectField } from './form-field';
import { SegmentNav } from './segment-nav';
import { TextLink } from './text-link';
import { Money } from './value';
import { PriceHistory, type PriceHistoryData } from './price-history';
import { hasHistoryData } from './price-history-points';
import { ItemThumb } from './item-image';
import { WishToggle } from './wishlist-actions';
import { CorrectButton, type CorrectionTarget } from './catalog-correction';
import { SortHead, useSortLabel, type SortHeadLink } from './sort-head';
import { ListSkeleton } from './states';

type Href = ComponentProps<typeof Link>['href'];
export type PriceLine = { label: string; minor: number; currency: string };
/** `image`/`imageLarge`: Bildadressen oder `null` (Platzhalter), `alt`: Name mit Set und Nummer (Spec Bilder B3). */
type Pictured = { image?: string | null; imageLarge?: string | null; alt?: string; /** Korrigieren an der Zeile (Spec Katalog korrigieren §3.1). */ correct?: CorrectionTarget };
/** `variants`: Marken je Variante der Karte, eigene hervorgehoben (Spec Set-Fortschritt A2b). */
/** `set`: nur in der Kartenliste eines Spiels (Spec Karten §1): Set-Bezeichnung mit Verweis aufs Set. */
export type CatalogCardRow = Pictured & { wished: boolean; id: string; number: string | null; name: string; rarity: string | null; variants: { label: string; owned: boolean }[]; owned: number; prices: PriceLine[]; addHref: Href; history?: PriceHistoryData;
  set?: { label: string; href: Href } };
/** Kosten bis vollständig je Währung (Kern `setProgress`); `needs-collector` bei Profil Hobby. */
export type CompletionCostView = Record<string, { minor: number | null; priced: number; unpriced: number }> | 'needs-collector';
export type CatalogProductRow = Pictured & { wished: boolean; categoryId?: string | null; id: string; name: string; category: string; set: string; language: string; date: string | null; owned: number; prices: PriceLine[]; addHref: Href; history?: PriceHistoryData };

/** Fortschritt als Balken mit Text; der Balken ist Schmuck, der Text trägt die Zahl. */
export function Progress({ owned, total, label, className }: { owned: number; total: number; label: string; className?: string }) {
  const t = useTranslations('catalog');
  const share = total ? Math.round((owned / total) * 100) : 0;
  return (
    <div className={cn('grid gap-1', className)}>
      <span className="text-small text-muted-foreground tabular-nums">{label}</span>
      <div role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={owned} aria-label={t('progressLabel', { owned, total })} className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-primary" style={{ width: `${share}%` }} />
      </div>
    </div>
  );
}

/**
 * Kosten bis vollständig (Spec Set-Fortschritt A2c): je Währung „ab … bis vollständig“, Fehlende ohne Preis als Anzahl, nie 0 €; ohne
 * Fehlende nichts. Bei Hobby der Hinweis auf Profil Sammler statt eines Betrags.
 */
export function CostToComplete({ costs, className }: { costs: CompletionCostView; className?: string }) {
  const t = useTranslations('catalog');
  if (costs === 'needs-collector') return <span className={cn('block text-small text-muted-foreground', className)}>{t('costNeedsCollector')}</span>;
  const lines = Object.entries(costs).filter(([, c]) => c.priced + c.unpriced > 0);
  if (!lines.length) return null;
  return (
    <span className={cn('flex flex-wrap gap-x-3 text-small text-muted-foreground', className)}>
      {lines.map(([currency, c]) => (
        <span key={currency}>
          {c.minor === null ? t('costNoPrice', { count: c.unpriced }) : t.rich('costFrom', { amount: () => <Money minor={c.minor!} currency={currency} className="font-normal text-foreground" /> })}
          {c.minor !== null && c.unpriced > 0 && <>{', '}{t('costUnpriced', { count: c.unpriced })}</>}
        </span>
      ))}
    </span>
  );
}

/** Master-Set und Kosten bis vollständig einer Set-Zeile der Spielseite; die Kosten auch ohne Varianten (Karten ohne Master-Set). */
export function SetFacts({ master, costs }: { master: { owned: number; total: number }; costs: CompletionCostView | null }) {
  const t = useTranslations('catalog');
  const showCosts = costs === 'needs-collector' || (costs !== null && Object.values(costs).some(c => c.priced + c.unpriced > 0));
  if (!master.total && !showCosts) return null;
  return (
    <span className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-small text-muted-foreground">
      {master.total > 0 && <span className="tabular-nums">{t('masterProgress', master)}</span>}
      {showCosts && <CostToComplete costs={costs} />}
    </span>
  );
}

/** Schalter Karten | Master-Set der Set-Seite als zwei Verweise (`?master=1`), ohne JavaScript nutzbar. */
export function CountSwitch({ master, cardsHref, masterHref }: { master: boolean; cardsHref: Href; masterHref: Href }) {
  const t = useTranslations('catalog');
  const items = [{ key: 'cards', on: !master, href: cardsHref, label: t('countCards') }, { key: 'master', on: master, href: masterHref, label: t('countMaster') }];
  return <SegmentNav label={t('countLabel')} items={items} current="true" className="mb-4 md:max-w-xs" itemClassName="py-2" />;
}

/** Varianten einer Karte als Marken; eigene mit Haken und Text für Screenreader, nicht nur über die Farbe. */
function VariantMarks({ variants }: { variants: CatalogCardRow['variants'] }) {
  const t = useTranslations('catalog');
  if (!variants.length) return null;
  return (
    <span className="flex flex-wrap gap-1">
      {variants.map(v => (
        <Badge key={v.label} variant={v.owned ? 'default' : 'outline'} className={cn(!v.owned && 'text-muted-foreground')}>
          {v.owned && <Check aria-hidden />}{v.label}{v.owned && <span className="sr-only">{`, ${t('variantOwned')}`}</span>}
        </Badge>
      ))}
    </span>
  );
}

/** Name mit markiertem Treffer der Suche (`?q=`), etwa aus der globalen Suche. */
export function Highlighted({ text, q }: { text: string; q: string }) {
  return <>{highlight(text, q).map((part, i) => (part.mark ? <mark key={i} className="rounded-sm bg-accent px-0.5 text-accent-foreground">{part.text}</mark> : <span key={i}>{part.text}</span>))}</>;
}

/** Reiter eines Spiels mit Einzelkarten: Sets, Karten (Spec Karten §1) und, falls es welche gibt, Produkte; nur die vorhandenen. */
export function CatalogTabs({ game, active, cards, products }: { game: string; active: 'sets' | 'cards' | 'products'; cards: boolean; products: boolean }) {
  const t = useTranslations('catalog');
  const items = [{ key: 'sets', on: active === 'sets', href: { pathname: '/catalog/[game]' as const, params: { game } }, label: t('tabSets') },
    ...(cards ? [{ key: 'cards', on: active === 'cards', href: { pathname: '/catalog/[game]/cards' as const, params: { game } }, label: t('tabCards') }] : []),
    ...(products ? [{ key: 'products', on: active === 'products', href: { pathname: '/catalog/[game]/sealed' as const, params: { game } }, label: t('tabProducts') }] : [])];
  if (items.length < 2) return null;
  return <SegmentNav label={t('tabsLabel')} items={items} className="mb-5 md:max-w-md" />;
}

type Fields = { names: { page: string; sort: string; filter: string; q: string; set: string; rarity: string; category: string; minValue: string }; filters: Record<'all' | 'missing' | 'owned', string>; sortOptions: (kind: 'card' | 'cards' | 'sealed') => CatalogSortOption[] };

/**
 * Filter der Karten- und Produktlisten als GET-Formular: Suche, Zeigen, Sortierung; die Seite beginnt wieder bei 1. Die Sortierung ist ein Feld
 * mit je Schlüssel beiden Richtungen (Spec TCG-27 §2). `cards`: alle Karten eines Spiels (Spec Karten §1) mit Set-Auswahl (`sets`). `rarities`/`categories`: weitere
 * Auswahlfelder (Spec Katalog-Filter §2), nur mit Werten; bei Produkten steht in `sets` zuerst „Ohne Set“, wenn es das gibt.
 */
export function CatalogFilter({ action, kind, fields, state, sets, rarities, categories, minValueCurrency }: { action: string; kind: 'card' | 'cards' | 'sealed'; fields: Fields; state: { filter: string; sort: string; dir: string; q: string; master?: boolean; set?: string; rarity?: string; category?: string; minValue?: number }; sets?: { value: string; label: string }[]; rarities?: string[]; categories?: { value: string; label: string }[];
  /** Mindestwert anbieten (Spec TCG-27 §2b), Beträge in dieser Währung; nur wenn das Konto fremde Preise sieht. */ minValueCurrency?: string }) {
  const t = useTranslations('catalog');
  const sortLabel = useSortLabel(); const sorts = fields.sortOptions(kind);
  const sortValue = sorts.find(o => o.sort === state.sort && o.dir === state.dir)?.value ?? sorts[0].value;
  const format = useFormatter();
  const extras = [sets, rarities?.length ? rarities : undefined, categories?.length ? categories : undefined, minValueCurrency].filter(Boolean).length;
  const grid = extras >= 3 ? 'sm:grid-cols-3 lg:grid-cols-4' : extras === 2 ? 'sm:grid-cols-3 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1.5fr)_minmax(0,1.5fr)_1fr_1fr_auto]'
    : extras === 1 ? 'sm:grid-cols-[minmax(0,1.5fr)_minmax(0,2fr)_1fr_1fr_auto]' : 'sm:grid-cols-[minmax(0,2fr)_1fr_1fr_auto]';
  return (
    <form key={`${state.filter}|${state.sort}|${state.dir}|${state.minValue ?? ''}|${state.q}|${state.set ?? ''}|${state.rarity ?? ''}|${state.category ?? ''}`} action={action} method="get" aria-label={t('filterLabel')}
      className={cn('mb-4 grid grid-cols-2 items-end gap-3', grid)}>
      <Field id="catalog-q" label={t('search')} className="col-span-2 sm:col-span-1">
        <Input id="catalog-q" type="search" name={fields.names.q} defaultValue={state.q} maxLength={100} autoComplete="off" enterKeyHint="search" placeholder={kind === 'cards' ? t('searchCardsPlaceholder') : t('searchPlaceholder')} />
      </Field>
      {/* Set-Auswahl mit Suche (Spec TCG-27 §2a): „Alle Sets“ und „Ohne Set“ bleiben bei jeder Suche oben. */}
      {sets && <Field id="catalog-set" label={t('setFilter')} className="col-span-2 sm:col-span-1">
        <SearchSelect id="catalog-set" labelId="catalog-set-label" name={fields.names.set} defaultValue={state.set ?? ''} texts={{ search: t('setPickSearch'), empty: t('setPickEmpty'), count: t('setPickCount', { count: '{count}' }) }}
          pinned={[{ value: '', label: t('allSets') }, ...sets.filter(s => s.value === CATALOG_NO_SET)]} options={sets.filter(s => s.value !== CATALOG_NO_SET)} />
      </Field>}
      {!!rarities?.length && <SelectField id="catalog-rarity" label={t('rarityFilter')} name={fields.names.rarity} defaultValue={state.rarity ?? ''} className="col-span-2 sm:col-span-1"
        options={[{ value: '', label: t('allRarities') }, ...rarities.map(r => ({ value: r, label: r }))]} />}
      {!!categories?.length && <SelectField id="catalog-category" label={t('categoryFilter')} name={fields.names.category} defaultValue={state.category ?? ''} className="col-span-2 sm:col-span-1"
        options={[{ value: '', label: t('allCategories') }, ...categories]} />}
      {minValueCurrency && <SelectField id="catalog-min-value" label={t('minValueFilter')} name={fields.names.minValue} defaultValue={state.minValue === undefined ? '' : String(state.minValue)}
        options={[{ value: '', label: t('minValueAll') }, ...CATALOG_MIN_VALUES.map(v => ({ value: String(v), label: t('minValueFrom', { amount: format.number(v, { style: 'currency', currency: minValueCurrency, maximumFractionDigits: 0 }) }) }))]} />}
      <SelectField id="catalog-filter" label={t('filter')} name={fields.names.filter} defaultValue={fields.filters[state.filter as 'all']}
        options={[{ value: fields.filters.all, label: t('filterAll') }, { value: fields.filters.missing, label: t('filterMissing') }, { value: fields.filters.owned, label: t('filterOwned') }]} />
      <SelectField id="catalog-sort" label={t('sort')} name={fields.names.sort} defaultValue={sortValue}
        options={sorts.map(o => ({ value: o.value, label: sortLabel(o.sort, o.dir) }))} />
      {/* Der Schalter Master-Set bleibt beim Filtern erhalten. */}
      {state.master && <Input type="hidden" name="master" value="1" />}
      <Button type="submit" variant="secondary" className="col-span-2 h-11 sm:col-span-1">{t('apply')}</Button>
    </form>
  );
}

function Prices({ prices, className }: { prices: PriceLine[]; className?: string }) {
  if (!prices.length) return null;
  return <span className={cn('grid gap-0.5 text-body', className)}>{prices.map(p => <span key={`${p.label}-${p.currency}`} className="whitespace-nowrap"><span className="text-muted-foreground">{p.label} </span><Money minor={p.minor} currency={p.currency} className="font-semibold" /></span>)}</span>;
}

/** `compact`: nur das Symbol (Tabelle), damit Wunsch, Korrigieren und Hinzufügen in einer Reihe bleiben; der Name für Screenreader bleibt. */
function AddButton({ href, name, compact = false }: { href: Href; name: string; compact?: boolean }) {
  const t = useTranslations('catalog');
  return (
    <Button asChild variant="outline" size={compact ? 'icon-sm' : 'sm'}>
      <Link href={href} prefetch={false} aria-label={t('addLabel', { name })} title={compact ? t('add') : undefined}><Plus aria-hidden />{!compact && t('add')}</Link>
    </Button>
  );
}

function Owned({ count }: { count: number }) {
  const t = useTranslations('catalog');
  if (!count) return <span className="sr-only">{t('owned', { count })}</span>;
  return <span className={cn('whitespace-nowrap tabular-nums', count ? 'font-normal' : 'text-muted-foreground')}>{t('owned', { count })}</span>;
}

/** Aufklapper „Verlauf“ an der Katalogzeile, nur wo der Kern Verlauf liefert (T2.5); Katalog hat keine Objektseite. */
export function CatalogHistory({ row }: { row: { name: string; history?: PriceHistoryData } }) {
  const t = useTranslations('catalog');
  if (!row.history || !hasHistoryData(row.history)) return null;
  return <Disclosure summary={t('history')} className="col-span-full"><PriceHistory data={row.history} name={row.name} className="mt-1" /></Disclosure>;
}

/** Verlaufszeile der Tabelle, nur mit Daten: ohne sie bliebe eine leere Zeile, die first-cell-Locatoren leer matcht. */
function CatalogHistoryRow({ row, colSpan }: { row: { name: string; history?: PriceHistoryData }; colSpan: number }) {
  if (!hasHistoryData(row.history)) return null;
  return <TableDetailRow colSpan={colSpan}><CatalogHistory row={row} /></TableDetailRow>;
}

/** Eine Zeile als Kachel: Bild, Name, Angaben, darunter die Knöpfe; am Fuß eigener Stand und Preise. */
function CatalogTile({ row, q, kind, category, children }: { row: CatalogCardRow | CatalogProductRow; q: string; kind: 'card' | 'sealed'; category?: string | null; children: ReactNode }) {
  return (
    <Tile className={cn(row.owned > 0 && 'border-primary/40')}>
      <div className="flex items-start gap-3">
        <ItemThumb small={row.image} large={row.imageLarge} alt={row.alt ?? row.name} kind={kind} category={category} />
        <div className="grid min-w-0 flex-1 gap-0.5">
          <h3 className="font-semibold wrap-anywhere"><Highlighted text={row.name} q={q} /></h3>
          {children}
          <span className="mt-1 flex flex-wrap items-start gap-1"><WishToggle itemId={row.id} name={row.name} wished={row.wished} />{row.correct && <CorrectButton target={row.correct} />}<AddButton href={row.addHref} name={row.name} /></span>
        </div>
      </div>
      <div className="flex items-end justify-between gap-2 border-t border-border/40 pt-2 text-note">
        <Owned count={row.owned} />
        <Prices prices={row.prices} className="text-right" />
      </div>
      <CatalogHistory row={row} />
    </Tile>
  );
}

/** Set einer Kartenzeile als Verweis aufs Set (Kartenliste eines Spiels). */
function SetLink({ set }: { set: NonNullable<CatalogCardRow['set']> }) {
  return <TextLink underlined prefetch={false} href={set.href}>{set.label}</TextLink>;
}

/**
 * Karten eines Sets oder, mit `set` an den Zeilen, aller Sets eines Spiels (Spec Karten §1): als Kacheln, ab 1024 px Tabelle; mit eigenem
 * Stand, freigegebenen Preisen und „hinzufügen“.
 */
export function CatalogCards({ rows, q, caption, sortHeads }: { rows: CatalogCardRow[]; q: string; caption: string; /** Spaltenköpfe als Sortier-Verweise (Spec TCG-27); ohne sie Text. */ sortHeads?: { number: SortHeadLink; name: SortHeadLink; price: SortHeadLink } }) {
  const t = useTranslations('catalog');
  const number = (n: string | null) => n ?? t('noNumber');
  const withSet = rows.some(r => r.set);
  return (
    <>
      <TileList aria-label={caption}>
        {rows.map(r => (
          <CatalogTile key={r.id} row={r} q={q} kind="card">
            <p className="text-small text-muted-foreground">{r.set && <><SetLink set={r.set} />{', '}</>}<span className="tabular-nums">{number(r.number)}</span>{r.rarity && `, ${r.rarity}`}</p>
            <VariantMarks variants={r.variants} />
          </CatalogTile>
        ))}
      </TileList>
      <TableCard caption={caption}>
        <TableHeader>
          <TableRow>
            {withSet && <TableHead>{t('colSet')}</TableHead>}<SortHead label={t('colNumber')} link={sortHeads?.number} /><SortHead label={t('colName')} link={sortHeads?.name} /><TableHead>{t('colRarity')}</TableHead><TableHead>{t('colVariants')}</TableHead>
            <TableHead className="text-right">{t('colOwned')}</TableHead><SortHead label={t('colPrice')} link={sortHeads?.price} className="text-right" /><TableHead className="sr-only">{t('colActions')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.flatMap(r => [
            <TableRow key={r.id}>
              {withSet && <TableCell className="whitespace-normal">{r.set && <SetLink set={r.set} />}</TableCell>}
              <TableCell className="tabular-nums">{number(r.number)}</TableCell>
              <TableCell className="whitespace-normal text-body"><span className="flex min-w-40 items-center gap-3 wrap-anywhere"><ItemThumb small={r.image} large={r.imageLarge} alt={r.alt ?? r.name} kind="card" /><Highlighted text={r.name} q={q} /></span></TableCell>
              <TableCell className="whitespace-normal">{r.rarity ?? ''}</TableCell>
              <TableCell><VariantMarks variants={r.variants} /></TableCell>
              <TableCell className="text-right"><Owned count={r.owned} /></TableCell>
              <TableCell className="text-right"><Prices prices={r.prices} /></TableCell>
              <TableCell><span className="flex items-start justify-end gap-1"><WishToggle itemId={r.id} name={r.name} wished={r.wished} />{r.correct && <CorrectButton target={r.correct} />}<AddButton href={r.addHref} name={r.name} compact /></span></TableCell>
            </TableRow>,
            <CatalogHistoryRow key={`${r.id}-history`} row={r} colSpan={withSet ? 8 : 7} />,
          ])}
        </TableBody>
      </TableCard>
    </>
  );
}

/** Sealed-Produkte: Name, Kategorie, Set, Sprache bzw. Fassung und Datum („Datum unbekannt“), eigener Stand und „hinzufügen“. */
export function CatalogProducts({ rows, q, caption, sortHeads }: { rows: CatalogProductRow[]; q: string; caption: string; /** Spaltenköpfe als Sortier-Verweise (Spec TCG-27); ohne sie Text. */ sortHeads?: { name: SortHeadLink; date: SortHeadLink; price: SortHeadLink } }) {
  const t = useTranslations('catalog');
  const date = (d: string | null) => d ?? t('noDate');
  const joined = (parts: string[]) => parts.filter(Boolean).join(', ');
  return (
    <>
      <TileList aria-label={caption}>
        {rows.map(r => (
          <CatalogTile key={r.id} row={r} q={q} kind="sealed" category={r.categoryId}>
            <p className="text-small text-muted-foreground">{joined([r.category, r.set, r.language])}</p>
            <p className="text-small text-muted-foreground">{date(r.date)}</p>
          </CatalogTile>
        ))}
      </TileList>
      <TableCard caption={caption}>
        <TableHeader>
          <TableRow>
            <SortHead label={t('colName')} link={sortHeads?.name} /><TableHead>{t('colCategory')}</TableHead><TableHead>{t('colSet')}</TableHead><TableHead>{t('colLanguage')}</TableHead><SortHead label={t('colDate')} link={sortHeads?.date} />
            <TableHead className="text-right">{t('colOwned')}</TableHead><SortHead label={t('colPrice')} link={sortHeads?.price} className="text-right" /><TableHead className="sr-only">{t('colActions')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.flatMap(r => [
            <TableRow key={r.id}>
              <TableCell className="whitespace-normal text-body"><span className="flex min-w-40 items-center gap-3 wrap-anywhere"><ItemThumb small={r.image} large={r.imageLarge} alt={r.alt ?? r.name} kind="sealed" category={r.categoryId} /><Highlighted text={r.name} q={q} /></span></TableCell>
              <TableCell className="whitespace-normal">{r.category}</TableCell><TableCell className="whitespace-normal">{r.set}</TableCell><TableCell>{r.language}</TableCell>
              <TableCell className={cn('whitespace-nowrap', !r.date && 'text-muted-foreground')}>{date(r.date)}</TableCell>
              <TableCell className="text-right"><Owned count={r.owned} /></TableCell>
              <TableCell className="text-right"><Prices prices={r.prices} /></TableCell>
              <TableCell><span className="flex items-start justify-end gap-1"><WishToggle itemId={r.id} name={r.name} wished={r.wished} />{r.correct && <CorrectButton target={r.correct} />}<AddButton href={r.addHref} name={r.name} compact /></span></TableCell>
            </TableRow>,
            <CatalogHistoryRow key={`${r.id}-history`} row={r} colSpan={8} />,
          ])}
        </TableBody>
      </TableCard>
    </>
  );
}

/** Hinweis über der Liste bei aktivem Mindestwert (Spec TCG-27 §2b) mit Verweis, der den Filter entfernt. */
export function MinValueNote({ kind, value, currency, removeHref }: { kind: 'cards' | 'products'; value: number; currency: string; removeHref: Href }) {
  const t = useTranslations('catalog'); const format = useFormatter();
  const amount = format.number(value, { style: 'currency', currency, maximumFractionDigits: 0 });
  return (
    <p className="mb-3 flex flex-wrap items-baseline gap-x-2 text-small text-muted-foreground">
      <span>{kind === 'cards' ? t('minValueNoteCards', { amount }) : t('minValueNoteProducts', { amount })}</span>
      <TextLink underlined prefetch={false} href={removeHref}>{t('minValueRemove')}</TextLink>
    </p>
  );
}

/** Platzhalter, solange die Liste einer Katalogseite lädt (Suspense): Kopf und Filter stehen schon, nur die Liste kommt nach. */
export function CatalogListLoading() {
  const t = useTranslations('catalog');
  return <div aria-busy="true"><ListSkeleton rows={8} label={t('listLoading')} /></div>;
}

export function PartialBadge() {
  const t = useTranslations('catalog');
  return <Badge variant="outline" className="text-muted-foreground">{t('partial')}</Badge>;
}
