import { useTranslations } from 'next-intl';
import type { ComponentProps } from 'react';
import { Card } from '@/components/ui/card';
import type { OrderedSummary } from '@/core/collection/repo/list';
import type { Link } from '@/i18n/navigation';
import { TextLink } from './text-link';
import { Money } from './value';

type Href = ComponentProps<typeof Link>['href'];

/**
 * Zeile „Bestellt“ der Bestand-Oberseite (Spec Bestellt §2): Stück unterwegs und die Summe der Kaufpreise je Währung, nie über Währungen
 * addiert und im Privatmodus verdeckt. Bestellte Posten zählen noch nicht zum Bestand; die Links führen zu ihrer Ansicht.
 */
export function OrderedTile({ summary, cardsHref, sealedHref }: { summary: OrderedSummary; cardsHref: Href; sealedHref: Href }) {
  const t = useTranslations('collection');
  return (
    <Card as="section" variant="row" aria-label={t('orderedTitle')} className="mb-4 grid gap-2 py-4">
      <h2 className="font-semibold">{t('orderedTitle')}</h2>
      <p className="text-small">{t('orderedPieces', { count: summary.pieces })}</p>
      {Object.keys(summary.byCurrency).length > 0 && (
        <ul className="grid gap-0.5 text-section font-semibold">
          {Object.entries(summary.byCurrency).map(([currency, minor]) => <li key={currency}><Money minor={minor} currency={currency} sensitive /></li>)}
        </ul>
      )}
      {summary.withoutPrice > 0 && <p className="text-note text-muted-foreground">{t('orderedWithoutPrice', { count: summary.withoutPrice })}</p>}
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        <TextLink underlined href={cardsHref} className="w-fit text-small">{t('orderedCards')}</TextLink>
        <TextLink underlined href={sealedHref} className="w-fit text-small">{t('orderedSealed')}</TextLink>
      </div>
    </Card>
  );
}
