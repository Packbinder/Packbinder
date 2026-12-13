import { useTranslations } from 'next-intl';
import type { PriceAlertsView } from '@/core/pricing/alerts';
import { Link } from '@/i18n/navigation';
import { TileArrow } from './link-tile';

/** Zeile „Preis-Hinweise“ der Übersicht, zwischen zwei Linien (Richtung, Regel 4) (Spec Preis-Hinweise §1): nur Anzahlen, nie Beträge; je Währung gezählt, nie über Währungen addierte Summen. */
export function PriceAlertsTile({ view }: { view: PriceAlertsView }) {
  const t = useTranslations('overview');
  const parts = Object.values(view.byCurrency);
  const up = parts.reduce((sum, part) => sum + part.up.length, 0); const down = parts.reduce((sum, part) => sum + part.down.length, 0);
  // Der Zeitraum gilt nur für die Bewegungen; ein Zielpreis ist der Stand von heute.
  const details = [(up > 0 || down > 0) && t('alertsLead'), up > 0 && t('alertsUp', { count: up }), down > 0 && t('alertsDown', { count: down }), view.targets.length > 0 && t('alertsTargets', { count: view.targets.length })].filter(Boolean);
  return (
    <div className="border-y border-border/40">
      <Link href="/collection/alerts" className="group -mx-3 grid gap-0.5 rounded-md px-3 py-4 outline-none hover:bg-muted/60 focus-visible:ring-[3px] focus-visible:ring-ring">
        <span className="flex items-center justify-between gap-2"><span className="text-body font-semibold">{t('alertsCount', { count: view.count })}</span><TileArrow /></span>
        <span className="text-small text-muted-foreground">{details.join(' · ')}</span>
      </Link>
    </div>
  );
}
