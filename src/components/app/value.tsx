import { useFormatter, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { CircleSlash, Receipt, TriangleAlert, TrendingUp } from 'lucide-react';
import { FigureAmount } from './figure-amount';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { useCurrencyLabel } from './currency-label';
import { TextLink } from './text-link';

// Anzeige-Summen nach Spec §7.1: Richtwert = Marktwert + Kaufpreis-Ersatz; Stücke ohne Wert zählen nie als 0 €.
export type Totals = {
  valueMinor: number | null; marketMinor: number; fallbackMinor: number; fallbackPieces: number; withoutValue: number;
  // Einstand `null`: kein Stück mit bekanntem Kaufpreis (geschenkt zählt als 0 €). `hints` aus dem Preisabruf.
  costMinor: number | null; differenceMinor: number | null; comparablePieces: number; pieces: number; priceDay: string | null;
  hints?: readonly string[]; /** Stücke, deren Marktwert ein gehaltener Ausreißer ist (Summe hält den zugelassenen Wert, Spec Preise §5). */
  heldPieces?: number;
  /** Währung aller Beträge dieser Summe (Spec Preise §7.4); Summen verschiedener Währungen stehen getrennt, nie addiert. */
  currency: string;
  /** Datenstand am Wert, nur wenn er auffällt (Spec Preise §7.7b); sonst steht er nur in der Fußzeile. */
  notableDay?: string | null;
};
export type Basis = 'market' | 'purchase' | 'none';
export type Attribution = { de: string; en: string };

/** Ein Betrag in seiner Währung (Minor, 2 Nachkommastellen), formatiert nach der Sprache der Seite (Plan Preise T4.7a). */
/** Ganz aus Kaufpreis-Ersatz: Der Wert ist dann der Einstand und im Privatmodus verdeckt (Gegenlesen #80). */
export const fallbackOnly = (totals: Pick<Totals, 'fallbackPieces' | 'marketMinor'>) => totals.fallbackPieces > 0 && totals.marketMinor === 0;

/** Text, den der Privatmodus verdeckt (Spec Privatmodus §3): per CSS `•••`, Screenreader hören „verdeckt“. Ein Sichtschutz, keine Sicherheit. */
export function Sensitive({ children }: { children: ReactNode }) {
  const t = useTranslations('value');
  return <span data-sensitive=""><span data-sensitive-value="">{children}</span><span data-sensitive-cover="" className="sr-only">{t('hiddenAmount')}</span></span>;
}

export function Money({ minor, currency, signed = false, sensitive = false, className }: { minor: number; currency: string; signed?: boolean; /** Kaufpreis, Einstand, Gewinn und Co. (Spec Privatmodus §3). */ sensitive?: boolean; className?: string }) {
  const format = useFormatter();
  const amount = format.number(minor / 100, { style: 'currency', currency, signDisplay: signed ? 'exceptZero' : 'auto' });
  return <span className={cn('whitespace-nowrap tabular-nums', className)}>{sensitive ? <Sensitive>{amount}</Sensitive> : amount}</span>;
}

/** Ein Betrag oder „kein Wert“ — nie 0 € für ein fehlendes Stück. */
export function MaybeMoney({ minor, currency, signed, sensitive, className }: { minor: number | null; currency: string; signed?: boolean; sensitive?: boolean; className?: string }) {
  const t = useTranslations('value');
  return minor === null ? <span className={cn('text-muted-foreground', className)}>{t('noValue')}</span> : <Money minor={minor} currency={currency} signed={signed} sensitive={sensitive} className={className} />;
}

/** Name der Währung einer Summe, nur wenn mehrere Währungen nebeneinander stehen. */
export function CurrencyName({ currency, className }: { currency: string; className?: string }) {
  const label = useCurrencyLabel();
  return <span className={cn('text-note font-normal text-muted-foreground', className)}>{label([currency])}</span>;
}

export function BasisBadge({ basis }: { basis: Basis }) {
  const t = useTranslations('value');
  if (basis === 'market') return <Badge variant="secondary"><TrendingUp aria-hidden />{t('basisMarket')}</Badge>;
  if (basis === 'purchase') return <Badge variant="accent"><Receipt aria-hidden />{t('basisPurchase')}</Badge>;
  return <Badge variant="outline" className="text-muted-foreground"><CircleSlash aria-hidden />{t('basisNone')}</Badge>;
}

/**
 * Datenstand an einer Summe, nur wenn er auffällt (`notableDay`, Spec Preise §7.7b); Quellennamen stehen nie am Wert, sondern in der
 * Fußzeile der Seite (`PriceFooter`).
 */
export function AsOf({ day, className }: { day: string | null | undefined; className?: string }) {
  const t = useTranslations('value');
  const format = useFormatter();
  if (!day) return null;
  return <p className={cn('text-note text-muted-foreground', className)}>{t('asOf', { date: format.dateTime(new Date(`${day}T12:00:00Z`), { dateStyle: 'medium' }) })}</p>;
}

/** Ältester auffälliger Datenstand mehrerer Summen (je Währung). */
export const notableOf = (totals: Totals[]) => totals.map(p => p.notableDay).filter((d): d is string => !!d).sort()[0] ?? null;

export function DifferenceNote({ totals }: { totals: Totals }) {
  const t = useTranslations('value');
  return <span className="text-note text-muted-foreground">{t('differenceBasis', { comparable: totals.comparablePieces, total: totals.pieces })}</span>;
}

/**
 * Zusammensetzung des Richtwerts: Marktwert, Kaufpreis-Ersatz und Stücke ohne Wert, sichtbar getrennt (jede Summe, Spec §7.1).
 * Der Marktanteil steht nur da, wenn ein Stück einen Marktwert hat: ist die Quelle aus (Spec §12 Punkt 8), nie „Marktwert 0 €“.
 */
export function Composition({ totals, className }: { totals: Totals; className?: string }) {
  const t = useTranslations('value');
  const share = (minor: number) => `${Math.max(0, (minor / Math.max(1, totals.valueMinor ?? 0)) * 100)}%`;
  const marketPieces = totals.pieces - totals.fallbackPieces - totals.withoutValue;
  return (
    <div className={cn('grid gap-2', className)}>
      {/* Nebeneinander verrieten Gesamtwert und Marktanteil den Kaufpreis-Ersatz: im Privatmodus nur der Gesamtwert (Spec Privatmodus §3). */}
      {/* Schmal und ohne zweite Farbe (Richtung, Regel 3): Der Balken ist nur das Bild der Legende darunter. */}
      <div data-sensitive-block="" className="flex h-1 overflow-hidden rounded-full bg-muted" aria-hidden>
        <div className="bg-primary" style={{ width: share(totals.marketMinor) }} />
        <div className="bg-border" style={{ width: share(totals.fallbackMinor) }} />
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-note text-muted-foreground">
        {totals.valueMinor !== null && marketPieces > 0 && <li data-sensitive-block="" className="flex items-center gap-1.5"><span aria-hidden className="size-2 rounded-full bg-primary" />{t('market')} <Money minor={totals.marketMinor} currency={totals.currency} className="text-foreground" /></li>}
        {totals.valueMinor !== null && <li data-sensitive-block="" className="flex items-center gap-1.5"><span aria-hidden className="size-2 rounded-full bg-border" />{t('purchaseFallback')} <Money minor={totals.fallbackMinor} currency={totals.currency} className="text-foreground" /></li>}
        {totals.withoutValue > 0 && <li className="flex items-center gap-1.5"><span aria-hidden className="size-2 rounded-full border border-muted-foreground" />{t('withoutValue', { count: totals.withoutValue })}</li>}
      </ul>
    </div>
  );
}

function Count({ n }: { n: number }) {
  const format = useFormatter();
  return <span className="tabular-nums">{format.number(n)}</span>;
}

function Figure({ label, children, note }: { label: ReactNode; children: ReactNode; note?: ReactNode }) {
  return (
    <div className="grid content-start gap-0.5">
      <dt className="text-note text-muted-foreground">{label}</dt>
      <dd className="text-section font-semibold tabular-nums">{children}</dd>
      {note && <dd>{note}</dd>}
    </div>
  );
}

/** Nebenzahl am Kopf (Richtung, Regel 3): Beschriftung klein, Zahl in Textgröße halbfett; „kein Wert“ bleibt normal. `note` erläutert die Beschriftung. */
function HeadFigure({ label, minor, children, note }: { label: ReactNode; minor?: number | null; children: ReactNode; note?: ReactNode }) {
  return (
    <div className="grid min-w-0 max-w-full content-end gap-0.5">
      <dt className="text-small text-muted-foreground">{label}{note && <> <span className="block md:inline">{note}</span></>}</dt>
      <dd className={cn('text-body tabular-nums', minor !== null && 'font-semibold')}>{children}</dd>
    </div>
  );
}

/**
 * Kopf einer Seite mit Summe (Spec §8.2; Richtung, Regel 1): die Zahl frei auf dem Grund und als größte Schrift, daneben (am Handy
 * darunter) Einstand und Differenz als ruhige Reihe, darunter die Zusammensetzung. Die Übersicht nennt dazu „davon Karten“ und
 * „davon Sealed“; eine Liste (`title` „Richtwert“) bleibt bei zwei Nebenzahlen, damit am Handy der erste Posten ohne Scrollen zu
 * sehen ist (Regel 6). Je Kontowährung ein eigener Block (Plan Preise T4.7a); mit mehreren Währungen nennt die Überschrift die Währung.
 */
export function TotalsHero({ total, cards, sealed, named = false, title, compact = false, headingId }: { total: Totals; cards?: Totals; sealed?: Totals; named?: boolean; title?: ReactNode; compact?: boolean; headingId?: string }) {
  const t = useTranslations('value');
  const label = useCurrencyLabel();
  const id = headingId ?? `hero-total-${total.currency}`;
  const money = (minor: number | null, signed?: boolean, sensitive?: boolean) => <MaybeMoney minor={minor} currency={total.currency} signed={signed} sensitive={sensitive} />;
  return (
    <section aria-labelledby={id} className={cn("grid min-w-0 gap-4 sm:gap-6", compact && "gap-2")}>
      {/* Ab 768 px stehen die Nebenzahlen neben der Hauptzahl auf ihrer Grundlinie; ist die Zahl zu lang, rutschen sie darunter. */}
      <div className="flex flex-wrap items-end gap-x-14 gap-y-4 sm:gap-y-6">
        <div className="grid min-w-0 max-w-full gap-1">
          <div className="flex flex-wrap items-baseline gap-x-3">
            <h2 id={id} className="text-small text-muted-foreground">{title ? <>{title}{named && <> <CurrencyName currency={total.currency} className="text-small font-normal" /></>}</> : named ? t('totalIn', { currency: label([total.currency]) }) : t('total')}</h2>
            <AsOf day={total.notableDay} />
          </div>
          {/* Eine Lücke sieht nicht aus wie ein Betrag (Richtung, Regel 3): „kein Wert“ steht in der Größe eines Titels und normal. */}
          {total.valueMinor === null ? <p className="text-title font-normal">{money(null)}</p> : <FigureAmount compact={compact}>{money(total.valueMinor, false, fallbackOnly(total))}</FigureAmount>}
        </div>
        <dl className={cn("flex flex-wrap items-end gap-x-6 gap-y-4 sm:gap-x-10 md:pb-1", compact && "hidden md:flex")}>
          <HeadFigure label={t('cost')} minor={total.costMinor}>{money(total.costMinor, false, true)}</HeadFigure>
          <HeadFigure label={t('difference')} minor={total.differenceMinor} note={<DifferenceNote totals={total} />}>{money(total.differenceMinor, true, true)}</HeadFigure>
          {cards && <HeadFigure label={t('ofWhichCards')} minor={cards.valueMinor}><MaybeMoney minor={cards.valueMinor} currency={cards.currency} sensitive={fallbackOnly(cards)} /></HeadFigure>}
          {sealed && <HeadFigure label={t('ofWhichSealed')} minor={sealed.valueMinor}><MaybeMoney minor={sealed.valueMinor} currency={sealed.currency} sensitive={fallbackOnly(sealed)} /></HeadFigure>}
        </dl>
      </div>
      <Composition totals={total} className="max-w-md" />
    </section>
  );
}

/** Kennzahlen einer Art auf der Bestand-Oberseite (Spec §8.4), je Kontowährung ein Block, nie addiert (Plan Preise T4.7a). */
export function KpiPanel({ title, totals, footer }: { title: ReactNode; totals: Totals[]; footer?: ReactNode }) {
  const t = useTranslations('value');
  const named = totals.length > 1;
  return (
    <Card as="section" className="grid gap-4 p-5">
      <h2 className="font-semibold">{title}</h2>
      {totals.map(part => (
        <div key={part.currency} className={cn('grid gap-3', named && 'border-t border-border/40 pt-3 first-of-type:border-t-0 first-of-type:pt-0')}>
          {named && <CurrencyName currency={part.currency} />}
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
            <Figure label={t('value')}><MaybeMoney minor={part.valueMinor} currency={part.currency} sensitive={fallbackOnly(part)} /></Figure>
            <Figure label={t('cost')}><MaybeMoney minor={part.costMinor} currency={part.currency} sensitive /></Figure>
            <Figure label={t('difference')} note={<DifferenceNote totals={part} />}><MaybeMoney minor={part.differenceMinor} currency={part.currency} signed sensitive /></Figure>
            <Figure label={t('pieces')} note={part.withoutValue > 0 ? <span className="text-note text-muted-foreground">{t('withoutValue', { count: part.withoutValue })}</span> : undefined}><Count n={part.pieces} /></Figure>
          </dl>
          <Composition totals={part} />
        </div>
      ))}
      <AsOf day={notableOf(totals)} />
      {footer}
    </Card>
  );
}

/** Hinweis am Posten: die Quelle meldet einen auffälligen Rohwert, gezählt wird der Durchschnitt desselben Tages (Spec Preise §5). */
export function HeldOutlier({ rawMinor, countedMinor, currency, className }: { rawMinor: number; countedMinor: number; currency: string; className?: string }) {
  const t = useTranslations('value');
  const format = useFormatter();
  const raw = format.number(rawMinor / 100, { style: 'currency', currency });
  const counted = format.number(countedMinor / 100, { style: 'currency', currency });
  return (
    <p className={cn('flex items-center gap-1 text-note text-muted-foreground', className)}>
      <TriangleAlert aria-hidden className="size-3 shrink-0" />{t('heldOutlier', { raw, counted })}
    </p>
  );
}

/** Hinweis, wenn Stücke ohne Wert oder mit Kaufpreis-Ersatz in einer Summe stecken. */
export function ValueHints({ totals, action }: { totals: Totals; action?: ReactNode }) {
  const t = useTranslations('value');
  if (!totals.withoutValue && !totals.fallbackPieces && !totals.heldPieces) return null;
  return (
    // Erklärt nur und steht dauerhaft da (Richtung, Regel 8): Text in Grau auf dem Grund, ohne Fläche und Symbol.
    <div role="status" className="grid max-w-prose gap-1 text-small text-muted-foreground">
      {totals.withoutValue > 0 && <p>{t('withoutValueHint', { count: totals.withoutValue })}</p>}
      {totals.fallbackPieces > 0 && <p>{t('purchaseFallbackHint', { count: totals.fallbackPieces })}</p>}
      {!!totals.heldPieces && <p>{t('heldPiecesHint', { count: totals.heldPieces })}</p>}
      {action}
    </div>
  );
}

/** „nach Abschlag“ am Gesamtwert und in der Fußzeile (Spec Abschlag §3), Link zur Einstellung; nur mit eingeschaltetem Abschlag anzeigen. */
export function AfterDiscount({ className }: { className?: string }) {
  const t = useTranslations('value');
  return <TextLink underlined href={{ pathname: '/settings/account', hash: 'value-rules' }} className={cn('w-fit text-note', className)}>{t('afterDiscount')}</TextLink>;
}
/** Marktwert je Stück vor dem Abschlag und der Faktor, an der Bestandszeile (Spec Abschlag §3). */
export function DiscountNote({ marketMinor, percent, currency }: { marketMinor: number; percent: number; currency: string }) {
  const t = useTranslations('value');
  const format = useFormatter();
  return <span className="block text-note text-muted-foreground">{t('discountMarket')} <Money minor={marketMinor} currency={currency} /> × {format.number(percent)} %</span>;
}

/** Hinweis zum Datenstand, wenn der letzte Preisabruf einer angezeigten Währung gescheitert oder zu alt ist (Spec §7.1). */
export function PriceNotice({ totals, className }: { totals: Totals[]; className?: string }) {
  const t = useTranslations('value');
  const format = useFormatter();
  const stale = totals.filter(part => part.hints?.some(h => h === 'fetch-failed' || h === 'stale'));
  if (!stale.length) return null;
  const day = stale.map(part => part.priceDay).filter((d): d is string => !!d).sort()[0];
  const date = day && format.dateTime(new Date(`${day}T12:00:00Z`), { dateStyle: 'medium' });
  return (
    // Erklärt den Datenstand, zu tun ist nichts (Richtung, Regel 8): Text auf dem Grund, ohne Fläche und Symbol.
    <div role="status" className={cn('mb-5 grid max-w-prose gap-0.5 text-small', className)}>
      <p className="font-semibold">{date ? t('staleTitle', { date }) : t('staleTitleNoDate')}</p>
      <p className="text-muted-foreground">{date ? t('staleHintLast', { date }) : t('staleHintNone')}</p>
    </div>
  );
}
