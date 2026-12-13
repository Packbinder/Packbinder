import { useTranslations } from 'next-intl';
import type { ComponentProps, ReactNode } from 'react';
import { Link } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { TileArrow } from './link-tile';
import { AsOf, Composition, CurrencyName, MaybeMoney, notableOf, type Totals, fallbackOnly } from './value';

type Href = ComponentProps<typeof Link>['href'];

// Spalten der Zahlen ab 768 px; Kopf und Zeilen teilen sie, damit die Beträge an einer Kante stehen.
const SIDE = 'md:w-32 md:shrink-0 md:text-right';
const VALUE = 'md:w-40 md:shrink-0 md:text-right';

/**
 * Liste der Summen je Spiel oder Ordner als Buchzeilen (Richtung, Regel 4): Linien statt Kacheln, ab 768 px ein Kopf mit den
 * Spaltennamen, die sonst an jeder Zeile stünden. `linked` hält den Platz für den Pfeil frei.
 */
export function ValueRows({ linked = false, children }: { linked?: boolean; children: ReactNode }) {
  const t = useTranslations('value');
  return (
    <div>
      <div aria-hidden className="hidden items-baseline gap-x-6 pb-2 text-note text-muted-foreground md:flex">
        <span className="flex-1" />
        <span className={SIDE}>{t('cost')}</span><span className={SIDE}>{t('difference')}</span><span className={VALUE}>{t('value')}</span>
        {linked && <span className="w-4 shrink-0" />}
      </div>
      <ul className="border-t border-border/40">{children}</ul>
    </div>
  );
}

/**
 * Zeile je Spiel oder Ordner mit Wert, Aufteilung, Einstand, Differenz und auffälligem Datenstand (Spec §7.1, §8.2); je Kontowährung
 * ein Teil, nie addiert (Plan Preise T4.7a). Am Handy steht der Wert neben dem Namen, Einstand und Differenz darunter.
 */
export function ValueTile({ title, totals, href, meta }: { title: ReactNode; totals: Totals[]; href?: Href; meta?: ReactNode }) {
  const t = useTranslations('value');
  const named = totals.length > 1;
  const body = totals.map((part, i) => (
    <div key={part.currency} className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
      <div className="order-1 grid min-w-0 flex-1 gap-0.5">
        {i === 0 && <h3 className="text-body font-semibold wrap-anywhere">{title}</h3>}
        {named && <CurrencyName currency={part.currency} />}
        <p className="text-note text-muted-foreground">
          {i === 0 && meta}{i === 0 && meta && ', '}{t('differenceBasis', { comparable: part.comparablePieces, total: part.pieces })}
        </p>
      </div>
      <dl className="contents">
        <div className={cn('order-1 md:order-3', VALUE)}>
          <dt className="sr-only">{t('value')}</dt>
          <dd className={cn('text-section tabular-nums', part.valueMinor === null && 'text-body font-normal')}><MaybeMoney minor={part.valueMinor} currency={part.currency} sensitive={fallbackOnly(part)} /></dd>
        </div>
        <div className={cn('order-3 flex gap-1.5 text-small md:order-2 md:block', SIDE)}>
          <dt className="text-muted-foreground md:sr-only">{t('cost')}</dt>
          <dd className="tabular-nums"><MaybeMoney minor={part.costMinor} currency={part.currency} sensitive /></dd>
        </div>
        <div className={cn('order-3 flex gap-1.5 text-small md:order-2 md:block', SIDE)}>
          <dt className="text-muted-foreground md:sr-only">{t('difference')}</dt>
          <dd className="tabular-nums"><MaybeMoney minor={part.differenceMinor} currency={part.currency} sensitive signed /></dd>
        </div>
      </dl>
      {href && <span className="order-1 self-center md:order-3">{i === 0 ? <TileArrow /> : <span className="block w-4" />}</span>}
      {/* Umbruch am Handy: Einstand und Differenz stehen unter Name und Wert. */}
      <span aria-hidden className="order-2 basis-full md:hidden" />
      <div className="order-4 mt-1 basis-full"><Composition totals={part} className="md:max-w-md" /></div>
    </div>
  ));
  const layout = 'grid gap-3 py-4';
  return (
    <li className="border-b border-border/40">
      {href
        ? <Link href={href} className={cn(layout, 'group -mx-3 rounded-md px-3 outline-none hover:bg-muted/60 focus-visible:ring-[3px] focus-visible:ring-ring')}>{body}<AsOf day={notableOf(totals)} /></Link>
        : <article className={layout}>{body}<AsOf day={notableOf(totals)} /></article>}
    </li>
  );
}
