import { BackLink } from '@/components/app/text-link';
import { CalendarRange } from 'lucide-react';
import { getValueRules } from '@/core/pricing/value-rules';
import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import type { ComponentProps } from 'react';
import { pickName, today } from '@/app/_lib/collection-data';
import { priceSourceNotes } from '@/app/_lib/collection-view';
import { requirePageUser } from '@/app/_lib/session';
import { SelectField } from '@/components/app/form-field';
import { PageHeader, Section } from '@/components/app/page-header';
import { PriceFooter } from '@/components/app/price-footer';
import { EmptyNote, EmptyState } from '@/components/app/states';
import { TextLink } from '@/components/app/text-link';
import { CurrencyName, MaybeMoney, Money, Sensitive } from '@/components/app/value';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FigureAmount } from '@/components/app/figure-amount';
import { defaultReviewMonth, monthMovers, monthReview, reviewMonths, validMonth, type Mover } from '@/core/pricing/review';
import { getPathname, Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';

const MONTH_PARAM = { de: 'monat', en: 'month' } as const;

/**
 * Monatsrückblick (Spec Rückblick §4): je Kontowährung ein Block, nie eine Summe über Währungen. Standard ist der letzte abgeschlossene Monat; ein Monat ohne
 * Stand erscheint nicht und ist nie 0. Quellennamen nur in der Fußzeile, Gewinn und Erlös im Privatmodus verdeckt.
 */
export default async function ReviewPage({ params, searchParams }: { params: Promise<{ locale: Locale }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const ctx = await requirePageUser(locale);
  const t = await getTranslations({ locale, namespace: 'review_month' });
  const format = await getFormatter({ locale });
  const day = today();
  const raw = (await searchParams)[MONTH_PARAM[locale]];
  const asked = Array.isArray(raw) ? raw[0] : raw;
  const month = asked && validMonth(asked) ? asked : defaultReviewMonth(day);
  const [review, movers, months] = [await monthReview(ctx, month, { today: day }), await monthMovers(ctx, month, { today: day }), await reviewMonths(ctx)];
  const monthName = (value: string) => format.dateTime(new Date(`${value}-15T12:00:00Z`), { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const options = [...new Set([month, ...months])].sort().reverse().map(value => ({ value, label: monthName(value) }));
  const named = review.byCurrency.length > 1;
  const percent = (value: number) => format.number(value / 100, { style: 'percent', signDisplay: 'exceptZero', maximumFractionDigits: 1 });
  const moverList = (title: string, rows: Mover[], currency: string) => (
    <section aria-label={title} className="grid content-start gap-2">
      <h3 className="text-small font-semibold">{title}</h3>
      {rows.length === 0 ? <EmptyNote>{t('noMovers')}</EmptyNote> : (
        <ul className="grid gap-2">
          {rows.map(m => {
            const name = pickName({ en: m.nameEn, de: m.nameDe }, locale);
            const set = m.setNameEn ? pickName({ en: m.setNameEn, de: m.setNameDe }, locale) : null;
            const href: ComponentProps<typeof Link>['href'] = { pathname: m.kind === 'card' ? '/collection/cards' : '/collection/sealed', query: { posten: m.entryId } };
            return (
              <li key={m.entryId}>
                <Card variant="outlined" className="grid gap-1 p-5 text-small">
                  <TextLink prefetch={false} href={href} className="font-normal">{name}</TextLink>
                  {(set || m.number) && <p className="text-small text-muted-foreground">{[set, m.number].filter(Boolean).join(' · ')}</p>}
                  <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                    <span className="text-small text-muted-foreground tabular-nums">
                      {t('pieces', { count: m.quantity })} {t('fromTo', { from: format.number(m.fromMinor / 100, { style: 'currency', currency }), to: format.number(m.toMinor / 100, { style: 'currency', currency }) })}
                    </span>
                    <span className="font-semibold tabular-nums"><Money minor={m.changeMinor} currency={currency} signed /> <span className="text-small font-normal text-muted-foreground">{percent(m.percent)}</span></span>
                  </p>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
  return (
    <>
      <BackLink href="/collection">{t('back')}</BackLink>
      <PageHeader quiet={review.byCurrency.length > 0} title={t('title')} description={t('lead')} />
      <form action={getPathname({ href: '/collection/review', locale })} method="get" aria-label={t('monthLabel')} className="mb-5 flex max-w-md items-end gap-2">
        <SelectField id="review-month" label={t('month')} name={MONTH_PARAM[locale]} defaultValue={month} options={options} className="min-w-0 flex-1" />
        <Button type="submit" variant="secondary">{t('apply')}</Button>
      </form>
      {review.byCurrency.length === 0 ? <EmptyState icon={CalendarRange} title={t('emptyTitle')} body={t('emptyBody')} /> : (
        <>
          {review.byCurrency.map((part, i) => (
            <section key={part.currency} aria-label={named ? part.currency : t('valueTitle')} className="mb-10 grid gap-4">
              {named && <CurrencyName currency={part.currency} />}
              <dl className="grid gap-4 sm:grid-cols-2">
                <div className="grid content-start gap-0.5">
                  <dt className="text-small text-muted-foreground">{t('valueTitle')}</dt>
                  <dd>{part.valueMinor === null ? <p className="text-title font-normal"><MaybeMoney minor={part.valueMinor} currency={part.currency} sensitive={part.fallbackOnly} /></p> : <FigureAmount compact={i > 0}><MaybeMoney minor={part.valueMinor} currency={part.currency} sensitive={part.fallbackOnly} /></FigureAmount>}</dd>
                  <dd className="text-small text-muted-foreground">{t('valueNote', { days: part.days, total: part.monthDays })}</dd>
                </div>
                <div className="grid content-start gap-0.5">
                  <dt className="text-small text-muted-foreground">{t('change')}</dt>
                  {part.changeMinor === null
                    ? <dd className="text-section font-semibold text-muted-foreground">{t('noComparison')}</dd>
                    : <dd className="text-section font-semibold tabular-nums"><Money minor={part.changeMinor} currency={part.currency} signed sensitive={part.changeSensitive} />{part.changePercent !== null && <span className="ml-2 text-small font-normal text-muted-foreground">{part.changeSensitive ? <Sensitive>{percent(part.changePercent)}</Sensitive> : percent(part.changePercent)}</span>}</dd>}
                </div>
              </dl>
              <p className="text-small text-muted-foreground">{t('includes')} {t('newEntries', { count: review.newEntries })}</p>
              <div className="grid gap-4 border-t border-border/40 pt-4 md:grid-cols-2">
                {moverList(t('topTitle'), movers.byCurrency[part.currency]?.top ?? [], part.currency)}
                {moverList(t('flopTitle'), movers.byCurrency[part.currency]?.flop ?? [], part.currency)}
              </div>
              <p className="text-small text-muted-foreground">{t('moversLead')}</p>
            </section>
          ))}
        </>
      )}
      <Section id="review-sales" title={t('salesTitle')} description={t('salesCount', { count: review.sales.sales })}>
        {Object.keys(review.sales.byCurrency).length > 0 && (
          <div className="grid gap-3 sm:grid-cols-2">
            {Object.entries(review.sales.byCurrency).map(([currency, sales]) => (
              <Card key={currency} variant="outlined" className="grid gap-2 p-5">
                {Object.keys(review.sales.byCurrency).length > 1 && <CurrencyName currency={currency} />}
                <dl className="grid grid-cols-2 gap-2 text-small">
                  <div><dt className="text-muted-foreground">{t('salesProfit')}</dt><dd className="text-section font-semibold"><MaybeMoney minor={sales.profitMinor} currency={currency} signed sensitive /></dd></div>
                  <div><dt className="text-muted-foreground">{t('salesRevenue')}</dt><dd className="text-section font-semibold"><Money minor={sales.revenueMinor} currency={currency} sensitive /></dd></div>
                </dl>
              </Card>
            ))}
          </div>
        )}
        {review.sales.withoutPrice > 0 && <p className="text-small text-muted-foreground">{t('salesWithoutPrice', { count: review.sales.withoutPrice })}</p>}
        {review.sales.withoutProfit > 0 && <p className="text-small text-muted-foreground">{t('salesWithoutProfit', { count: review.sales.withoutProfit })}</p>}
      </Section>
      <PriceFooter notes={priceSourceNotes([...review.sources, ...movers.sources])} discounted={(await getValueRules(ctx)).on} importedUntil={review.importedUntil} />
    </>
  );
}
