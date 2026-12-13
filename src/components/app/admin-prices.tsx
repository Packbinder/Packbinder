'use client';
import { Database } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Card } from '@/components/ui/card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeading } from '@/components/ui/dialog';
import { RadioCard } from '@/components/ui/radio';
import { useAdminCall } from './admin-call';
import { ConfirmDialog } from './dialogs';
import { FormAlert } from './form-alert';
import type { ActionResult } from '@/app/_lib/errors';
import { useScopedAction, type ScopedAction } from './scoped-action';
import { ProfileFacts } from './profile-facts';
import { EmptyNote } from './states';

export type PriceProfileId = 'hobby' | 'collector' | 'pro';
export type AdminPriceRow = { id: string; name: string; bytes: number; quarantine: { at: string; file: string } | null };
export type AdminPriceBlocked = { name: string; neededBytes: number; freeBytes: number };

export function useSize() {
  const format = useFormatter();
  return (bytes: number) => bytes >= 1_000_000
    ? format.number(bytes / 1_000_000, { style: 'unit', unit: 'megabyte', maximumFractionDigits: 1 })
    : format.number(Math.max(1, Math.round(bytes / 1000)), { style: 'unit', unit: 'kilobyte' });
}

function DeleteDialog({ row, action }: { row: AdminPriceRow; action: (gameId: string) => Promise<ActionResult<object>> }) {
  const t = useTranslations('admin');
  const size = useSize();
  const { run, pending, failure } = useAdminCall();
  const [open, setOpen] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!confirmed) return;
    const timer = window.setTimeout(() => setReady(true), 1500);
    return () => window.clearTimeout(timer);
  }, [confirmed]);
  return (
    <ConfirmDialog open={open} onOpenChange={value => { setOpen(value); setConfirmed(false); setReady(false); }} trigger={<Button variant="outline" size="sm" aria-label={t('pricesDeleteFor', { game: row.name })}>{t('pricesDelete')}</Button>}
      onSubmit={event => { event.preventDefault(); if (!confirmed) { setReady(false); setConfirmed(true); return; } if (!ready) return; void run(() => action(row.id), () => { setOpen(false); setConfirmed(false); setReady(false); }); }} pending={pending || (confirmed && !ready)} failure={failure} variant="destructive"
      title={t('pricesDeleteTitle', { game: row.name })} body={t(confirmed ? 'pricesDeleteFinalBody' : 'pricesDeleteBody', { size: size(row.bytes) })} submit={t(confirmed ? 'pricesDeleteConfirm' : 'pricesDeleteNext')} />
  );
}

/** Preisdateien je Spiel (Spec Preise §4.5/§4.6): Hinweise bei blockiertem Umzug und Quarantäne, Löschen mit Größe im Worker. */
export function AdminPriceData({ rows, blocked, action: scoped }: { rows: AdminPriceRow[]; blocked: AdminPriceBlocked | null; action: ScopedAction<[string], object> }) {
  const t = useTranslations('admin');
  const format = useFormatter();
  const size = useSize();
  const action = useScopedAction(scoped);
  return (
    <div className="grid gap-3">
      {blocked && (
        <Alert variant="info">
          <AlertTitle>{t('pricesBlockedTitle')}</AlertTitle>
          <AlertDescription>{t('pricesBlocked', { game: blocked.name, needed: size(blocked.neededBytes), free: size(blocked.freeBytes) })}</AlertDescription>
        </Alert>
      )}
      {rows.filter(row => row.quarantine).map(row => (
        <Alert key={`q-${row.id}`} variant="info">
          <AlertTitle>{t('pricesQuarantineTitle', { game: row.name })}</AlertTitle>
          <AlertDescription>{t('pricesQuarantine', { date: format.dateTime(new Date(row.quarantine!.at), { dateStyle: 'medium', timeStyle: 'short' }), file: row.quarantine!.file })}</AlertDescription>
        </Alert>
      ))}
      {!rows.length
        ? <EmptyNote>{t('pricesEmpty')}</EmptyNote>
        : (
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {rows.map(row => (
              <Card as="li" variant="row" key={row.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="grid min-w-0 gap-0.5">
                  <span className="font-normal">{row.name}</span>
                  <span className="flex items-center gap-1.5 text-small text-muted-foreground"><Database aria-hidden className="size-4" />{t('pricesSize', { size: size(row.bytes) })}</span>
                </div>
                <DeleteDialog row={row} action={action} />
              </Card>
            ))}
          </ul>
        )}
    </div>
  );
}

type Preview = { from: PriceProfileId; to: PriceProfileId; down: boolean; bytes: number };
/**
 * Preisumfang der Instanz (Spec Preise §2): Hobby, Sammler oder Pro. Aufwärts ohne Rückfrage; abwärts nennt eine Rückfrage die
 * Größe außerhalb des neuen Umfangs und bietet das Löschen an. Ohne Löschen bleiben die Daten stehen, werden aber nicht
 * fortgeschrieben und nicht angezeigt.
 */
export function PriceProfileForm({ profile, sizes = [], preview: scopedPreview, change: scopedChange }: {
  profile: PriceProfileId; /** `priceSize` der eingeschalteten Spiele für die erwartete Größe. */ sizes?: { initial: number; perYear: number }[];
  preview: ScopedAction<[PriceProfileId], Preview>; change: ScopedAction<[PriceProfileId, boolean], object>;
}) {
  const t = useTranslations('admin');
  const tc = useTranslations('common');
  const size = useSize();
  const preview = useScopedAction(scopedPreview); const change = useScopedAction(scopedChange);
  const { run, pending, failure } = useAdminCall();
  const [choice, setChoice] = useState<PriceProfileId>(profile);
  const [ask, setAsk] = useState<Preview | null>(null);
  const label = { hobby: t('profileHobby'), collector: t('profileCollector'), pro: t('profilePro') } as const;

  const submit = () => run(() => preview(choice), result => { if (result.down) setAsk(result); else void run(() => change(choice, false)); });
  return (
    <Card as="form" className="grid gap-4 p-5" onSubmit={event => { event.preventDefault(); if (choice !== profile) void submit(); }}>
      <FormAlert code={failure} />
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-small font-normal">{t('profileTitle')}</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {(['hobby', 'collector', 'pro'] as const).map(id => (
            <RadioCard key={id} name="profile" value={id} checked={choice === id} onChange={() => setChoice(id)} className="grid h-full gap-1">
              <span className="font-normal">{label[id]}</span>
              <ProfileFacts profile={id} sizes={sizes} />
            </RadioCard>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending || choice === profile}>{t('profileApply')}</Button>
        {choice === profile && <p className="text-small text-muted-foreground">{t('profileCurrent', { profile: label[profile] })}</p>}
      </div>
      <Dialog open={ask !== null} onOpenChange={open => { if (!open) setAsk(null); }}>
        <DialogContent closeLabel={tc('close')}>
          <DialogHeading title={t('profileDownTitle', { profile: ask ? label[ask.to] : '' })} body={t('profileDownBody', { size: size(ask?.bytes ?? 0) })} />
          <FormAlert code={failure} />
          <DialogFooter>
            <DialogClose asChild><Button type="button" variant="outline">{tc('cancel')}</Button></DialogClose>
            <Button type="button" variant="secondary" disabled={pending} onClick={() => void run(() => change(ask!.to, false), () => setAsk(null))}>{t('profileDownKeep')}</Button>
            <Button type="button" variant="destructive" disabled={pending} onClick={() => void run(() => change(ask!.to, true), () => setAsk(null))}>{t('profileDownPrune')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
