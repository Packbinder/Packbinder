import { Bell, BellOff } from 'lucide-react';
import type { ComponentProps } from 'react';
import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { pickName, today } from '@/app/_lib/collection-data';
import { priceSourceNotes } from '@/app/_lib/collection-view';
import { requirePageUser } from '@/app/_lib/session';
import { wishlistSearch } from '@/app/_lib/wishlist-view';
import { PageHeader, Section } from '@/components/app/page-header';
import { PriceFooter } from '@/components/app/price-footer';
import { EmptyState } from '@/components/app/states';
import { TextLink } from '@/components/app/text-link';
import { CurrencyName, Money } from '@/components/app/value';
import { Card } from '@/components/ui/card';
import { priceAlerts, type PriceAlert } from '@/core/pricing/alerts';
import { getValueRules } from '@/core/pricing/value-rules';
import { Link } from '@/i18n/navigation';
import { BackLink } from '@/components/app/text-link';
import type { Locale } from '@/i18n/routing';

/**
 * Preis-Hinweise (Spec Preis-Hinweise §1, §2): was sich am eigenen Bestand in den letzten 7 Tagen über den Grenzen des Kontos bewegt hat, je Währung getrennt nach gestiegen und gefallen,
 * dazu erreichte Zielpreise der Wunschliste. Immer der aktuelle Stand, kein Gelesen-Status. Die Seite nennt die Bewegung und empfiehlt nichts; Quellennamen nur in der Fußzeile.
 */
export default async function PriceAlertsPage({ params }: { params: Promise<{ locale: Locale }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const ctx = await requirePageUser(locale);
  const t = await getTranslations({ locale, namespace: 'alerts' });
  const format = await getFormatter({ locale });
  const view = await priceAlerts(ctx, { today: today() });
  const money = (minor: number, currency: string) => format.number(minor / 100, { style: 'currency', currency });
  const percent = (value: number) => format.number(value / 100, { style: 'percent', signDisplay: 'exceptZero', maximumFractionDigits: 1 });
  const nameOf = (row: { nameEn: string; nameDe: string | null }) => pickName({ en: row.nameEn, de: row.nameDe }, locale);
  const detailOf = (row: { setNameEn: string | null; setNameDe: string | null; number: string | null }) => [row.setNameEn ? pickName({ en: row.setNameEn, de: row.setNameDe }, locale) : null, row.number].filter(Boolean).join(' · ');
  const list = (title: string, rows: PriceAlert[], currency: string) => rows.length > 0 && (
    <section aria-label={title} className="grid content-start gap-2">
      <h3 className="text-small font-semibold">{title}</h3>
      <ul className="grid gap-2">
        {rows.map(row => {
          const href: ComponentProps<typeof Link>['href'] = { pathname: row.kind === 'card' ? '/collection/cards' : '/collection/sealed', query: { posten: row.entryId } };
          return (
            <li key={row.entryId}>
              <Card variant="outlined" className="grid gap-1 p-5 text-small">
                <TextLink prefetch={false} href={href} className="font-normal">{nameOf(row)}</TextLink>
                {detailOf(row) && <p className="text-note text-muted-foreground">{detailOf(row)}</p>}
                <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                  <span className="text-note text-muted-foreground tabular-nums">{t('fromTo', { from: money(row.fromMinor, currency), to: money(row.toMinor, currency) })}</span>
                  <span className="font-semibold tabular-nums"><Money minor={row.changeMinor} currency={currency} signed /> <span className="text-note font-normal text-muted-foreground">{t('perPiece')} · {percent(row.percent)}</span></span>
                </p>
              </Card>
            </li>
          );
        })}
      </ul>
    </section>
  );
  const parts = Object.entries(view.byCurrency).filter(([, part]) => part.up.length + part.down.length > 0);
  const wishlistHref = { pathname: '/collection/wishlist' as const, query: wishlistSearch(locale, { page: 1, game: '', sort: 'date', reached: true }) };
  return (
    <>
      <BackLink href="/collection">{t('back')}</BackLink>
      <PageHeader title={t('title')} description={t('lead')} />
      {!view.on ? <EmptyState icon={BellOff} title={t('offTitle')} body={t('offBody')} action={<TextLink href="/settings/account">{t('offLink')}</TextLink>} /> : (
        <>
          <p className="mb-4 text-note text-muted-foreground">
            {t('limits', { percent: format.number(view.settings.percent), min: format.number(view.settings.minMinor / 100, { minimumFractionDigits: 2 }) })} <TextLink href="/settings/account">{t('limitsLink')}</TextLink>
          </p>
          {view.count === 0 && <EmptyState icon={Bell} title={t('emptyTitle')} body={t('emptyBody')} />}
          {parts.map(([currency, part]) => (
            <Card key={currency} as="section" aria-label={parts.length > 1 ? currency : t('title')} className="mb-4 grid gap-4 p-5">
              {parts.length > 1 && <CurrencyName currency={currency} />}
              <div className="grid gap-4 md:grid-cols-2">
                {list(t('up'), part.up, currency)}
                {list(t('down'), part.down, currency)}
              </div>
            </Card>
          ))}
          {view.targets.length > 0 && (
            <Section id="alert-targets" title={t('targets')}>
              <ul className="grid gap-2 md:grid-cols-2">
                {view.targets.map(row => (
                  <li key={row.id}>
                    <Card variant="outlined" className="grid gap-1 p-5 text-small">
                      <TextLink href={wishlistHref} className="font-normal">{nameOf(row)}</TextLink>
                      {detailOf(row) && <p className="text-note text-muted-foreground">{detailOf(row)}</p>}
                      <p className="text-note text-muted-foreground tabular-nums">{t('targetLine', { target: money(row.targetMinor, row.currency), price: money(row.priceMinor, row.currency) })}</p>
                    </Card>
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </>
      )}
      <PriceFooter notes={priceSourceNotes(view.sources)} discounted={view.on && parts.length > 0 && (await getValueRules(ctx)).on} />
    </>
  );
}
