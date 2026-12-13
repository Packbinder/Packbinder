import { ExternalLink } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import type { ComponentProps, ReactNode } from 'react';
import { Link } from '@/i18n/navigation';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Disclosure } from '@/components/ui/disclosure';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { gradeBadge } from '@/core/collection/grading';
import { cn } from '@/lib/utils';
import { DiscountNote, CurrencyName, HeldOutlier, MaybeMoney, Money, type Basis, type Totals } from './value';
import { CostToComplete, Progress, type CompletionCostView } from './catalog-list';
import { PriceHistory, type PriceHistoryData } from './price-history';
import { hasHistoryData } from './price-history-points';
import { ItemThumb } from './item-image';
import { TextLink } from './text-link';

/**
 * Wert eines Postens in einer Kontowährung (Plan Preise T4.7a); die Differenz nur in der Kaufpreiswährung. Rohwert auffällig, die
 * Summe hält den zugelassenen Wert (Spec Preise §5): Hinweis mit Rohwert je Stück.
 */
export type RowValue = { currency: string; basis: Basis; valueMinor: number | null; differenceMinor: number | null; held?: boolean; rawMinor?: number | null; countedMinor?: number | null; discount?: { marketMinor: number; percent: number } };
type Common = {
  id: string; game: string; language: string; quantity: number;
  // Je Kontowährung ein Wert in deren Reihenfolge, nie addiert; Einstand in der Kaufpreiswährung.
  values: RowValue[]; costMinor: number | null; purchaseCurrency: string; disabled?: boolean; gift?: boolean;
  // Preisverlauf (T2.5), nur wo `itemPriceHistory` Daten liefert; die Sichtbarkeit entscheidet der Server.
  history?: PriceHistoryData;
  // Link je Posten (Cardmarket, Spec §7.3), Bearbeiten/Löschen als fertiges Element, Objekt nicht mehr im Katalog.
  offersHref?: string | null; actions?: ReactNode; retired?: boolean;
  // Herkunft „aus Öffnung: <Produkt>, <Datum>“ (Spec Öffnen §5) und Status des Postens.
  origin?: { name: string; statusAt: string | null; href?: ComponentProps<typeof Link>['href'] } | null;
  /** Status und Datum des Wechsels; bei `ordered` das Bestelldatum (Spec Bestellt §2). */
  status?: string; statusAt?: string | null;
  // Bild (Spec Bilder B3/B4): eigenes Foto oder Katalogbild, klein in der Liste, groß im Detail; sonst Platzhalter.
  image?: string | null; imageLarge?: string | null; alt?: string;
  // Verkauf (Spec Verkaufen §2) im Archiv: Datum, Plattform, Erlös und Gewinn; `null` heißt unbekannt.
  sale?: { date: string | null; platform: string | null; currency: string | null; revenueMinor: number | null; costMinor: number | null; profitMinor: number | null } | null;
  // Grading (Spec Grading §3): Kennzeichen an der Zeile, Zertifikat in den Details.
  grade?: { company: string; label: string; cert: string | null } | null;
};
const joined = (parts: (string | null | undefined)[]) => parts.filter(Boolean).join(', ');
export type CardRow = Common & { set: string; setCode: string; number: string; name: string; variant: string; condition: string };
export type SealedRow = Common & { name: string; category: string; categoryId?: string | null; set: string; condition: 'sealed' | 'damaged'; own?: boolean;
  /** Am aktiven Posten „Öffnen“, am geöffneten das Inhalts-Panel (Spec Öffnen §5). */
  opening?: ReactNode; };

function Actions({ name, row, opening }: { name: string; row: Common; opening?: ReactNode }) {
  const t = useTranslations('collection');
  return (
    <div className="ml-auto flex w-max max-w-64 flex-wrap items-center justify-end gap-0.5 text-muted-foreground pointer-coarse:max-w-52 pointer-coarse:gap-1">
      {opening}
      {row.offersHref && (
        <Button asChild variant="quiet" size="icon-sm">
          <a href={row.offersHref} target="_blank" rel="noopener noreferrer" aria-label={t('offers', { name })}><ExternalLink aria-hidden /></a>
        </Button>
      )}
      {row.actions}
    </div>
  );
}

function Retired({ row }: { row: Common }) {
  const t = useTranslations('collection');
  return row.retired ? <Badge variant="outline" className="ml-2 text-muted-foreground">{t('retired')}</Badge> : null;
}

/** Kennzeichen „PSA 10“ an der Zeile (Spec Grading §3). */
function GradeMark({ row, className = 'ml-2' }: { row: Common; className?: string }) {
  return row.grade ? <Badge variant="outline" className={className}>{gradeBadge(row.grade.company, row.grade.label)}</Badge> : null;
}

/** Zertifikat und Hinweis am Wert (Spec Grading §2): die Quellen führen keine Preise je Note, der Marktwert ist der der Rohkarte. */
function GradeNote({ row }: { row: Common }) {
  const t = useTranslations('collection');
  if (!row.grade) return null;
  return <>{row.grade.cert && <span className="block text-note text-muted-foreground">{t('gradeCertLine', { cert: row.grade.cert })}</span>}
    {row.values.some(v => v.basis === 'market') && <span className="block text-note text-muted-foreground">{t('gradeNoPremium')}</span>}</>;
}

/** Herkunft „aus Öffnung: <Produkt>, <Datum>“ (Spec Öffnen §5) als kleine Zeile am Inhalts-Posten. */
function Origin({ row }: { row: Common }) {
  const t = useTranslations('collection');
  const format = useFormatter();
  if (!row.origin) return null;
  const date = row.origin.statusAt ? new Date(`${row.origin.statusAt}T00:00:00Z`) : null;
  const text = t('openedFromLabel', { name: row.origin.name, date: date ? format.dateTime(date, { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }) : '—' });
  // Sprung zur Öffnung im Archiv, fokussierbar (Nachbesserung PR #59).
  return row.origin.href
    ? <Link prefetch={false} href={row.origin.href} className="block text-note text-muted-foreground underline underline-offset-4 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring">{text}</Link>
    : <span className="text-note text-muted-foreground">{text}</span>;
}

/**
 * Verkauf am Posten im Archiv (Spec Verkaufen §2): „verkauft am …, über …“, dann Erlös und Gewinn. Ohne Preis, ohne Einstand oder in
 * anderer Währung steht statt des Gewinns ein Hinweis; nie 0 als Ersatz.
 */
function Sale({ row }: { row: Common }) {
  const t = useTranslations('collection');
  const format = useFormatter();
  const sale = row.sale; if (!sale) return null;
  const date = sale.date ? format.dateTime(new Date(`${sale.date}T00:00:00Z`), { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }) : '—';
  return (
    <span className="mt-0.5 grid gap-0.5 text-note text-muted-foreground">
      <span>{sale.platform ? t('soldOnVia', { date, platform: sale.platform }) : t('soldOn', { date })}</span>
      {sale.revenueMinor === null || sale.currency === null ? <span>{t('saleNoPrice')}</span> : (
        <span className="flex flex-wrap gap-x-3">
          <span>{t('saleRevenue')} <Money minor={sale.revenueMinor} currency={sale.currency} sensitive className="text-foreground" /></span>
          {sale.profitMinor !== null
            ? <span>{t('saleProfit')} <Money minor={sale.profitMinor} currency={sale.currency} signed sensitive className="font-normal text-foreground" /></span>
            : <span>{sale.costMinor === null ? t('saleNoCost') : t('saleOtherCurrency')}</span>}
        </span>
      )}
    </span>
  );
}

/** „bestellt am …“ am Posten der Ansicht „Bestellt“ (Spec Bestellt §2). */
function Ordered({ row }: { row: Common }) {
  const t = useTranslations('collection');
  const format = useFormatter();
  if (row.status !== 'ordered' || !row.statusAt) return null;
  return <span className="mt-0.5 block text-note text-muted-foreground">{t('orderedOn', { date: format.dateTime(new Date(`${row.statusAt}T00:00:00Z`), { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }) })}</span>;
}

function Cost({ row, inline = false }: { row: Common; inline?: boolean }) {
  const t = useTranslations('value');
  if (row.costMinor === null) return <span className="text-muted-foreground">{t('noValue')}</span>;
  return <span><Money minor={row.costMinor} currency={row.purchaseCurrency} sensitive />{row.gift && <span className={cn('text-note text-muted-foreground', inline ? 'ml-1' : 'block')}>{t('gift')}</span>}</span>;
}

/**
 * Werte je Währung untereinander, in der Reihenfolge der Kontowährungen: der Richtwert halbfett, „kein Wert“ normal (Richtung, Regel 3).
 * Die Wertquelle steht nur dabei, wenn sie vom Markt abweicht; „kein Wert“ sagt der Betrag schon selbst.
 */
function Values({ row }: { row: Common }) {
  const t = useTranslations('value');
  return (
    <span className="grid justify-items-end gap-0.5 text-body">
      {row.values.map(v => (
        <span key={v.currency} className="grid justify-items-end">
          <MaybeMoney minor={v.valueMinor} currency={v.currency} sensitive={v.basis === 'purchase'} className={v.valueMinor === null ? undefined : 'font-semibold'} />
          {v.basis === 'purchase' && <span className="text-note text-muted-foreground">{t('basisPurchase')}</span>}
        </span>
      ))}
    </span>
  );
}

/** Differenz je Währung; steht die Kaufpreiswährung nicht unter den Kontowährungen, ein Hinweis statt einer Differenz (Spec Preise §7.7). */
function Differences({ row }: { row: Common }) {
  const t = useTranslations('value');
  const shown = row.values.filter(v => v.differenceMinor !== null);
  if (row.costMinor !== null && !row.values.some(v => v.currency === row.purchaseCurrency)) return <span className="text-note text-muted-foreground">{t('otherCurrency', { currency: row.purchaseCurrency })}</span>;
  return shown.length ? <span className="grid justify-items-end gap-0.5">{shown.map(v => <Money key={v.currency} minor={v.differenceMinor!} currency={v.currency} signed sensitive />)}</span> : null;
}

function Held({ row }: { row: Common }) {
  return <><GradeNote row={row} />{row.values.filter(v => v.held && v.rawMinor != null && v.countedMinor != null).map(v => <HeldOutlier key={v.currency} rawMinor={v.rawMinor!} countedMinor={v.countedMinor!} currency={v.currency} />)}
    {row.values.filter(v => v.discount).map(v => <DiscountNote key={`discount-${v.currency}`} marketMinor={v.discount!.marketMinor} percent={v.discount!.percent} currency={v.currency} />)}</>;
}

function Disabled({ row, className }: { row: Common; className?: string }) {
  const t = useTranslations('collection');
  return row.disabled ? <Badge variant="muted" title={t('gameOff')} className={className}>{t('gameOffShort')}</Badge> : null;
}

/** Aufklapper „Verlauf“ am Posten: die Stufenkomponente, nur wo der Kern Verlauf liefert. */
function History({ row, name }: { row: Common; name: string }) {
  const t = useTranslations('collection');
  if (!row.history || !hasHistoryData(row.history)) return null;
  // Name für Screenreader am Aufklapper; `w-0 min-w-full`: Das Diagramm macht weder die Spalte noch die Tabelle breiter.
  return <div className="w-0 min-w-full"><Disclosure summary={<><span>{t('history')}</span><span className="sr-only"> {name}</span></>}><PriceHistory data={row.history} name={name} className="mt-1" /></Disclosure></div>;
}

/** Ein Posten als Zeile am Handy (Richtung, Regel 4): Bild links, Name und Merkmale, Wert rechts; darunter Einstand, Differenz und Handlungen. */
function EntryTile({ row, title, lines, extra, kind, category, opening }: { row: Common; title: string; lines: ReactNode[]; extra?: ReactNode; kind: 'card' | 'sealed'; category?: string | null; opening?: ReactNode }) {
  const tv = useTranslations('value');
  return (
    <li className={cn('grid gap-2 border-b border-border/40 py-4')}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <ItemThumb size="medium" small={row.image} large={row.imageLarge} alt={row.alt ?? title} kind={kind} category={category} />
        <div className="grid min-w-0 flex-1 basis-40 gap-0.5">
          <h3 className="text-body font-semibold wrap-anywhere">{title}<Retired row={row} /></h3>
          <GradeMark row={row} className="w-fit" />
          {lines.map((l, i) => <p key={i} className="text-small text-muted-foreground wrap-anywhere">{l}</p>)}
        </div>
        <div className="ml-auto grid shrink-0 justify-items-end gap-1 text-right">
          <Values row={row} />
          <Disabled row={row} />
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-small">
        <span className="text-muted-foreground">{tv('cost')} <span className="text-foreground"><Cost row={row} inline /></span>{row.costMinor !== null && !row.values.some(v => v.currency === row.purchaseCurrency)
          ? <span className="block">{tv('otherCurrency', { currency: row.purchaseCurrency })}</span>
          : row.values.filter(v => v.differenceMinor !== null).map(v => <span key={v.currency}>{', '}{tv('difference')} <Money minor={v.differenceMinor!} currency={v.currency} signed sensitive className="text-foreground" /></span>)}</span>
        <Actions name={title} row={row} opening={opening} />
      </div>
      <Held row={row} />
      <History row={row} name={title} />
      {extra}
    </li>
  );
}

// Kanten der Zeile: Die Zellen am Rand schließen mit dem Grund ab, damit Text und Linie dieselbe Kante haben.
const HEAD = 'px-4 font-normal first:pl-0 last:pr-0';
const CELL = 'px-4 py-4 align-top first:pl-0 last:pr-0';

/**
 * Tabelle der Bestandslisten ab 1024 px, auf dem Grund zwischen zwei Linien statt in einer Karte (Richtung, Regel 4); `nameLabel`
 * benennt die erste Spalte (Name oder Produkt). Die Namensspalte nimmt den Platz, den die Zahlen übrig lassen.
 */
function EntryTable({ caption, nameLabel, children }: { caption: string; nameLabel: string; children: ReactNode }) {
  const t = useTranslations('collection');
  const tv = useTranslations('value');
  return (
    <div className="hidden border-b border-border/40 lg:block">
      <Table className="text-body">
        <caption className="sr-only">{caption}</caption>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className={cn(HEAD, 'w-full')}>{nameLabel}</TableHead>
            <TableHead className={cn(HEAD, 'text-right')}>{t('colQuantity')}</TableHead>
            <TableHead className={cn(HEAD, 'text-right')}>{tv('cost')}</TableHead><TableHead className={cn(HEAD, 'text-right')}>{tv('difference')}</TableHead>
            <TableHead className={cn(HEAD, 'text-right')}>{tv('value')}</TableHead><TableHead className={cn(HEAD, 'sr-only')}>{t('colActions')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>{children}</TableBody>
      </Table>
    </div>
  );
}

/** Tabellenzeile eines Postens: Bild, Name, Merkmale und Verlauf links, dahinter Menge, Einstand, Differenz und der Richtwert als letzte Zahl. */
function EntryRow({ row, name, badge, meta, traits, opening, kind, category }: { row: Common; name: string; badge?: ReactNode; meta: ReactNode; traits: ReactNode; opening?: ReactNode; kind: 'card' | 'sealed'; category?: string | null }) {
  return (
    <TableRow >
      <TableCell className={cn(CELL, 'whitespace-normal')}>
        <div className="flex min-w-64 items-start gap-4">
          <ItemThumb size="medium" small={row.image} large={row.imageLarge} alt={row.alt ?? name} kind={kind} category={category} />
          <div className="min-w-0 flex-1 wrap-anywhere">
            <span className="block text-body font-semibold">{name}{badge}<GradeMark row={row} /><Retired row={row} /><Disabled row={row} className="ml-2" /></span>
            <span className="mt-0.5 block text-small text-muted-foreground">{meta}</span>
            <span className="block text-small text-muted-foreground">{traits}</span>
            <Sale row={row} /><Ordered row={row} /><Origin row={row} /><Held row={row} />
            {row.status === 'opened' && opening && <div className="mt-2">{opening}</div>}
            <History row={row} name={name} />
          </div>
        </div>
      </TableCell>
      <TableCell className={cn(CELL, 'text-right tabular-nums')}>{row.quantity}</TableCell>
      <TableCell className={cn(CELL, 'text-right')}><Cost row={row} /></TableCell>
      <TableCell className={cn(CELL, 'text-right')}><Differences row={row} /></TableCell>
      <TableCell className={cn(CELL, 'text-right')}><Values row={row} /></TableCell>
      {/* Mit dem Finger hält die Spalte vier feste 44-px-Ziele; zusätzliche Handlungen brechen um. */}
      <TableCell className={CELL}><div className="pointer-coarse:min-w-[188px]"><Actions name={name} row={row} opening={row.status === 'active' ? opening : undefined} /></div></TableCell>
    </TableRow>
  );
}

export function CardList({ rows, caption }: { rows: CardRow[]; caption: string }) {
  const t = useTranslations('collection');
  const tc = useTranslations('condition');
  const cond = (c: string) => tc(c as 'NM');
  return (
    <>
      <ul className="border-t border-border/40 lg:hidden">
        {rows.map(r => <EntryTile key={r.id} row={r} title={r.name} kind="card" extra={<><Sale row={r} /><Ordered row={r} /><Origin row={r} /></>}
          lines={[joined([r.game, `${r.set} ${r.number}`.trim()]), `${joined([r.variant, r.language, cond(r.condition)])}, ${r.quantity} ×`]} />)}
      </ul>
      <EntryTable caption={caption} nameLabel={t('colName')}>
        {rows.map(r => (
          <EntryRow key={r.id} row={r} name={r.name} kind="card"
            meta={<>{r.game}{r.set && <>, <span className="sr-only">{t('colSet')} </span>{r.set}</>}{r.number && <>{r.set ? ' ' : ', '}<span className="sr-only">{t('colNumber')} </span><span className="tabular-nums">{r.number}</span></>}</>}
            traits={joined([r.variant, r.language, cond(r.condition)])} />
        ))}
      </EntryTable>
    </>
  );
}

export function SealedList({ rows, caption }: { rows: SealedRow[]; caption: string }) {
  const t = useTranslations('collection');
  const tc = useTranslations('condition');
  const ta = useTranslations('add');
  return (
    <>
      <ul className="border-t border-border/40 lg:hidden">
        {rows.map(r => <EntryTile key={r.id} row={r} title={r.name} kind="sealed" category={r.categoryId} opening={r.status === 'active' ? r.opening : undefined} extra={<><Sale row={r} /><Ordered row={r} /><Origin row={r} />{r.status === 'opened' && r.opening}</>}
          lines={[joined([r.game, r.category, r.set]), `${joined([r.language, tc(r.condition)])}, ${r.quantity} ×${r.own ? `, ${ta('own')}` : ''}`]} />)}
      </ul>
      <EntryTable caption={caption} nameLabel={t('colProduct')}>
        {rows.map(r => (
          <EntryRow key={r.id} row={r} name={r.name} kind="sealed" category={r.categoryId} opening={r.opening}
            badge={r.own && <Badge variant="outline" className="ml-2">{ta('own')}</Badge>}
            meta={joined([r.game, r.category, r.set])} traits={<>{r.language}, {tc(r.condition)}</>} />
        ))}
      </EntryTable>
    </>
  );
}

type Href = ComponentProps<typeof Link>['href'];

/**
 * Kopf einer Set-Gruppe im Bestand „nach Set“ (Spec Set-Fortschritt A2): eigener Wert, Einstand und Differenz im Set je Kontowährung,
 * Fortschritt (Karten, Master-Set), Kosten bis vollständig und der Verweis auf die fehlenden Karten im Katalog.
 */
export type SetHeadData = {
  id: string; title: string; totals: Totals[];
  progress: { cards: { total: number; owned: number }; master: { total: number; owned: number } } | null;
  costs: CompletionCostView | null; missingHref: Href | null;
};
export function SetGroup({ head, children }: { head: SetHeadData; children: ReactNode }) {
  const tv = useTranslations('value');
  const tc = useTranslations('catalog');
  const t = useTranslations('collection');
  const id = `set-${head.id}`;
  const named = head.totals.length > 1;
  return (
    <section aria-labelledby={id} className="mt-6 grid grid-cols-1 gap-3 first:mt-0">
      <Card variant="row" className="grid gap-3 py-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
        <div className="grid gap-2">
          <h2 id={id} className="text-body font-semibold">{head.title}</h2>
          {head.progress && head.progress.cards.total > 0 && (
            <>
              <Progress owned={head.progress.cards.owned} total={head.progress.cards.total} label={tc('cardProgress', head.progress.cards)} className="max-w-sm" />
              <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-note text-muted-foreground">
                {head.progress.master.total > 0 && <span className="tabular-nums">{tc('masterProgress', head.progress.master)}</span>}
                {head.costs && <CostToComplete costs={head.costs} />}
              </span>
            </>
          )}
          {head.missingHref && head.progress && head.progress.cards.owned < head.progress.cards.total && (
            <TextLink underlined prefetch={false} href={head.missingHref} className="w-fit text-small">{t('setMissing')}</TextLink>
          )}
        </div>
        <div className="grid gap-2">
          {head.totals.map(total => (
            <div key={total.currency} className="grid gap-0.5">
              {named && <CurrencyName currency={total.currency} />}
              <dl className="grid grid-cols-3 gap-x-4 text-small">
                <div className="grid"><dt className="text-note text-muted-foreground">{tv('value')}</dt><dd className="font-semibold"><MaybeMoney minor={total.valueMinor} currency={total.currency} sensitive={total.fallbackPieces > 0} /></dd></div>
                <div className="grid"><dt className="text-note text-muted-foreground">{tv('cost')}</dt><dd><MaybeMoney minor={total.costMinor} currency={total.currency} sensitive /></dd></div>
                <div className="grid"><dt className="text-note text-muted-foreground">{tv('difference')}</dt><dd><MaybeMoney sensitive minor={total.differenceMinor} currency={total.currency} signed /></dd></div>
              </dl>
            </div>
          ))}
        </div>
      </Card>
      {children}
    </section>
  );
}

/** Blättern zu 50 je Seite; ohne Ziel (Entwürfe) sind die Knöpfe gesperrt. */
export function Pager({ from, to, total, prevHref, nextHref, label }: { from: number; to: number; total: number; prevHref?: Href | null; nextHref?: Href | null; label?: string }) {
  const t = useTranslations('common');
  const step = (href: Href | null | undefined, label: string) => href
    ? <Button asChild variant="outline" size="sm"><Link prefetch={false} href={href}>{label}</Link></Button>
    : <Button variant="outline" size="sm" disabled>{label}</Button>;
  return (
    <nav aria-label={label ?? t('pages')} className="mt-3 flex items-center justify-between gap-2 text-small text-muted-foreground">
      <span>{t('pageRange', { from, to, total })}</span>
      <div className="flex gap-2">
        {step(prevHref, t('previous'))}
        {step(nextHref, t('next'))}
      </div>
    </nav>
  );
}
