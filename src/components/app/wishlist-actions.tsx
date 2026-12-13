'use client';
import { Heart } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { addMissingToWishlistAction, toggleWishAction } from '@/app/_lib/wishlist-actions';
import { Button } from '@/components/ui/button';
import { StatusNote } from '@/components/ui/status-note';
import { useRouter } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { FormAlert } from './form-alert';
import { callAction, useScopedAction } from './scoped-action';

/** Schalter „Auf die Wunschliste“ an einer Katalogzeile: wirkt sofort, ohne Auswahl von Variante und Sprache (Spec Wunschliste §1). */
export function WishToggle({ itemId, name, wished }: { itemId: string; name: string; wished: boolean }) {
  const t = useTranslations('wishlist');
  const toggle = useScopedAction(toggleWishAction);
  const [on, setOn] = useState(wished);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  async function click() {
    setPending(true); setFailure(null);
    await callAction(() => toggle(itemId), data => setOn(data.wished), setFailure);
    setPending(false);
  }
  return (
    <span className="grid justify-items-end gap-1">
      <Button type="button" variant="quiet" size="icon-sm" aria-pressed={on} aria-label={t('toggle', { name })} title={on ? t('toggleOn') : t('toggleOff')} disabled={pending} onClick={click}>
        <Heart aria-hidden className={cn(on && 'fill-primary text-primary')} />
      </Button>
      <FormAlert code={failure} />
    </span>
  );
}

/** „Fehlende auf die Wunschliste“ der Set-Seite: ein Klick, eine Transaktion; die Meldung nennt das Ergebnis und den Rest über der Grenze. */
export function AddMissingToWishlist({ gameId, setId, master }: { gameId: string; setId: string; master: boolean }) {
  const t = useTranslations('wishlist');
  const add = useScopedAction(addMissingToWishlistAction);
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [done, setDone] = useState<{ added: number; capped: number } | null>(null);
  async function click() {
    setPending(true); setFailure(null); setDone(null);
    await callAction(() => add({ gameId, setId, master }), data => { setDone(data); router.refresh(); }, setFailure);
    setPending(false);
  }
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Button type="button" variant="outline" size="sm" disabled={pending} onClick={click}>{t('addMissing')}</Button>
      {done && <StatusNote>{t('addedMissing', { count: done.added })}{done.capped > 0 && ` ${t('addedCapped', { count: done.capped })}`}</StatusNote>}
      <FormAlert code={failure} />
    </span>
  );
}
