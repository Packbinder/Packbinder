'use client';
import { FileClock } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';

// Hinzufügen aus dem Katalog (Nachtrag Katalog-Ansicht): Die ausdrücklich angeklickte Auswahl hat Vorrang. Ein gehaltener
// Entwurf dieses Kontos für etwas anderes wird nicht still angewandt, sondern angeboten.
const norm = (v: unknown) => (typeof v === 'string' ? v.trim().toUpperCase() : '');

const filled = (v: unknown) => typeof v === 'string' && v.trim() !== '';
/** `apply`: Entwurf nennt dieselbe Auswahl (oder es gibt keine); `offer`: er hält Eigenes und wird angeboten; `ignore`: verwerfen. */
export type DraftUse = 'apply' | 'offer' | 'ignore';

/** Entwurf einer Karte gegen die angeklickte Karte: nur dieselbe Karte wird still angewandt. */
export function cardDraftUse(draft: Record<string, unknown>, target: { game: string; set: string; number: string } | undefined): DraftUse {
  if (!target) return 'apply';
  const same = (key: 'game' | 'set' | 'number') => norm(draft[key]) === norm(target[key]);
  if (same('set') && same('number') && (!filled(draft.game) || same('game'))) return 'apply';
  const own = (filled(draft.set) && !same('set')) || (filled(draft.number) && !same('number')) || filled(draft.purchasePrice) || filled(draft.purchaseDate);
  return own ? 'offer' : 'ignore';
}

/** Entwurf eines Produkts gegen das angeklickte Produkt: nur dasselbe Produkt wird still angewandt. */
export function sealedDraftUse(draft: Record<string, unknown>, targetId: string | undefined): DraftUse {
  if (!targetId) return 'apply';
  const chosen = draft.chosen as { id?: unknown } | null | undefined;
  if (chosen && chosen.id === targetId) return 'apply';
  const own = (!!chosen && typeof chosen.id === 'string') || ['query', 'ownName', 'url', 'purchasePrice', 'purchaseDate'].some(k => filled(draft[k]));
  return own ? 'offer' : 'ignore';
}

export function DraftNotice({ name, onDiscard, onSwitch }: { name: string; onDiscard: () => void; onSwitch: () => void }) {
  const t = useTranslations('add');
  return (
    <Card role="status" variant="row" className="mb-5 flex flex-wrap items-center justify-between gap-3 border-border py-4 text-small">
      <span className="flex items-start gap-2"><FileClock aria-hidden className="mt-0.5 size-4 shrink-0" />{name ? t('draftConflict', { name }) : t('draftConflictUnnamed')}</span>
      <span className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" onClick={onDiscard}>{t('draftDiscard')}</Button>
        <Button type="button" size="sm" variant="secondary" onClick={onSwitch}>{t('draftSwitch')}</Button>
      </span>
    </Card>
  );
}
