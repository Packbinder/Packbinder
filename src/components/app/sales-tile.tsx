import { useTranslations } from 'next-intl';
import type { ComponentProps } from 'react';
import { Link } from '@/i18n/navigation';
import type { SalesSummary } from '@/core/collection/repo/list';
import { cn } from '@/lib/utils';
import { TextLink } from './text-link';
import { CurrencyName, MaybeMoney, Money } from './value';

type Href = ComponentProps<typeof Link>['href'];

/**
 * Block „Verkäufe“ der Übersicht, zwischen zwei Linien wie die Zeilen daneben (Richtung, Regel 4) (Spec Verkaufen §2): je Verkaufswährung Gewinn gesamt und im laufenden Jahr sowie der Erlös, nie über
 * Währungen addiert; darunter Verkäufe ohne Preis und ohne Gewinn als Zahl. Erscheint auch ohne aktiven Posten.
 */
export function SalesTile({ summary, links }: { summary: SalesSummary; links: { href: Href; label: string }[] }) {
  const t = useTranslations('overview');
  const parts = Object.entries(summary.byCurrency);
  const named = parts.length > 1;
  return (
    <article className="grid content-start gap-3 border-y border-border/40 py-4">
      {/* Die Überschrift „Verkäufe“ trägt der Abschnitt der Übersicht; der Block nennt die Zahl. */}
      <p className="text-body font-semibold">{t('salesCount', { count: summary.sales })}</p>
      {parts.map(([currency, part]) => (
        <div key={currency} className={cn('grid gap-2', named && 'border-t border-border/40 pt-3 first-of-type:border-t-0 first-of-type:pt-0')}>
          {named && <CurrencyName currency={currency} />}
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-small sm:flex sm:flex-wrap sm:gap-x-12">
            <div><dt className="text-muted-foreground">{t('salesProfit')}</dt><dd className="text-body font-semibold"><MaybeMoney minor={part.profitMinor} currency={currency} sensitive signed /></dd></div>
            <div><dt className="text-muted-foreground">{t('salesProfitYear', { year: summary.year })}</dt><dd className="text-body font-semibold"><MaybeMoney minor={part.profitYearMinor} currency={currency} sensitive signed /></dd></div>
            <div><dt className="text-muted-foreground">{t('salesRevenue')}</dt><dd className="text-body font-semibold"><Money minor={part.revenueMinor} currency={currency} sensitive /></dd></div>
          </dl>
        </div>
      ))}
      {(summary.withoutPrice > 0 || summary.withoutProfit > 0) && (
        <ul className="grid gap-0.5 text-note text-muted-foreground">
          {summary.withoutPrice > 0 && <li>{t('salesWithoutPrice', { count: summary.withoutPrice })}</li>}
          {summary.withoutProfit > 0 && <li>{t('salesWithoutProfit', { count: summary.withoutProfit })}</li>}
        </ul>
      )}
      <div className="flex flex-wrap gap-x-4 gap-y-1 pointer-coarse:gap-y-8">
        {links.map(link => (
          <TextLink underlined key={link.label} href={link.href} className="w-fit text-small">{link.label}</TextLink>
        ))}
      </div>
    </article>
  );
}
