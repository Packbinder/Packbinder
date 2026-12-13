import { useFormatter, useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';

export type PriceProfileId = 'hobby' | 'collector' | 'pro';
type Size = { initial: number; perYear: number };

/**
 * Erwartete Größe je Profil (Spec Preise §3) aus `priceSize` der gewählten bzw. eingeschalteten Spiele: Hobby speichert nur, was ein
 * Bestand braucht, und wächst mit ihm (keine feste Zahl); Sammler hält dazu die aktuellen Preise aller Produkte (höchstens die
 * Anfangsgröße); Pro speichert Preise und Verlauf aller Produkte. Ohne Spiele hängt die Größe von ihnen ab.
 */
export function profileSize(profile: PriceProfileId, sizes: Size[]):
  { key: 'hobbySize' | 'sizeUnknown'; values: Record<string, never> } | { key: 'collectorSize'; values: { initial: number } } | { key: 'proSize'; values: { initial: number; perYear: number } } {
  if (profile === 'hobby') return { key: 'hobbySize', values: {} };
  if (!sizes.length) return { key: 'sizeUnknown', values: {} };
  const initial = Math.round(sizes.reduce((sum, g) => sum + g.initial, 0) * 10) / 10;
  if (profile === 'collector') return { key: 'collectorSize', values: { initial } };
  return { key: 'proSize', values: { initial, perYear: Math.round(sizes.reduce((sum, g) => sum + g.perYear, 0)) } };
}

/**
 * Unterschiede der Preisprofile als Stichpunkte (Wunsch Oliver, Belegfreigabe PR #49): aktueller Preis für wen, Verlauf für wen,
 * erwartete Größe, womit der Speicher wächst. Gleich im Assistenten und in Verwaltung → Instanz.
 */
export function ProfileFacts({ profile, sizes, className }: { profile: PriceProfileId; sizes: Size[]; className?: string }) {
  const t = useTranslations('priceProfile');
  const format = useFormatter();
  const size = profileSize(profile, sizes);
  const mb = (n: number) => format.number(n, { maximumFractionDigits: 1 });
  const sizeText = size.key === 'collectorSize' ? t('collectorSize', { initial: mb(size.values.initial) })
    : size.key === 'proSize' ? t('proSize', { initial: mb(size.values.initial), perYear: mb(size.values.perYear) }) : t(size.key);
  const facts = [[t('labelCurrent'), t(`${profile}Current`)], [t('labelHistory'), t(`${profile}History`)], [t('labelSize'), sizeText], [t('labelGrowth'), t(`${profile}Growth`)]];
  return (
    <ul className={cn('grid list-disc gap-0.5 pl-4 text-small text-muted-foreground marker:text-muted-foreground', className)}>
      {facts.map(([label, value]) => <li key={label}><span className="font-normal text-foreground">{label}:</span> {value}</li>)}
    </ul>
  );
}
