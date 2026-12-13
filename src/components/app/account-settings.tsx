'use client';
import { Card } from '@/components/ui/card';
import { Disclosure } from '@/components/ui/disclosure';
import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';
import type { ActionFailure } from '@/app/_lib/errors';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { StatusNote } from '@/components/ui/status-note';
import { useRouter } from '@/i18n/navigation';
import { PasswordInput } from './auth-forms';
import { FileInput } from './file-input';
import { useFormScope } from './form-scope';
import { discardBrowserDrafts } from './form-state';
import { FormAlert, useFieldError } from './form-alert';
import { Field } from './form-field';
import { uploadRestore } from './restore-upload';
import { uploadPhotoArchive } from './photo-upload';
import { reloadAfterAccountChange, useScopedAction, type ScopedAction } from './scoped-action';
import { Panel } from './settings-panels';
import { useActionForm } from './use-action-form';

type Action = ScopedAction<[FormData], object>;

/** Eigenes Passwort ändern (Spec §8.5): aktuelles und neues; beide Felder werden nie gespeichert (`data-no-persist`). */
export function PasswordForm({ action: scoped }: { action: Action }) {
  const action = useScopedAction(scoped);
  const t = useTranslations('settings');
  const [saved, setSaved] = useState(false);
  const { formRef, onSubmit, pending, failure } = useActionForm('account-password', action, (_data, form) => { form.reset(); setSaved(true); });
  const fieldError = useFieldError(failure);
  return (
    <Panel title={t('password')}>
      <form ref={formRef} onSubmit={onSubmit} onChange={() => setSaved(false)} className="grid gap-4" noValidate>
        <FormAlert code={failure && !failure.field ? failure.code : null} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="current-password" label={t('passwordCurrent')} error={fieldError('currentPassword')}>
            <PasswordInput id="current-password" name="currentPassword" invalid={!!fieldError('currentPassword')} describedBy={fieldError('currentPassword') ? 'current-password-error' : undefined} />
          </Field>
          <Field id="new-password" label={t('passwordNew')} hint={t('passwordNewHint')} error={fieldError('newPassword')}>
            <PasswordInput id="new-password" name="newPassword" autoComplete="new-password" invalid={!!fieldError('newPassword')} describedBy={fieldError('newPassword') ? 'new-password-error' : 'new-password-hint'} />
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={pending}>{t('password')}</Button>
          {saved && <StatusNote>{t('passwordChanged')}</StatusNote>}
        </div>
      </form>
    </Panel>
  );
}

/** Export (JSON, CSV) über die Download-Routen und Wiederherstellen über `POST /api/restore`. */
export function DataForms({ maxBytes, photos }: { maxBytes: number; photos?: { pending: number; discard: ScopedAction<[], object> } }) {
  const t = useTranslations('settings');
  const router = useRouter();
  const scope = useFormScope();
  const [pending, setPending] = useState(false);
  // Neuer Schlüssel nach dem Einspielen: die Dateiauswahl zeigt wieder „Keine Datei gewählt“.
  const [round, setRound] = useState(0);
  const [failure, setFailure] = useState<ActionFailure | null>(null);
  const [done, setDone] = useState<{ skipped: number; wishlistDropped: number } | null>(null);
  const size = Math.floor(maxBytes / (1024 * 1024) * 10) / 10;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const file = form.querySelector<HTMLInputElement>('input[type="file"]')?.files?.[0];
    setDone(null);
    setFailure(null);
    if (!file) return;
    setPending(true);
    const result = await uploadRestore(file, maxBytes, scope);
    setPending(false);
    if (result.ok) {
      setRound(r => r + 1);
      setDone({ skipped: result.data.warnings.length, wishlistDropped: result.data.wishlistDropped ?? 0 });
      router.refresh();
      return;
    }
    if (result.code === 'UNAUTHORIZED') {
      router.replace({ pathname: '/sign-in', query: { next: window.location.pathname + window.location.search, expired: '1' } });
      return;
    }
    // Die Seite gehörte zu einem anderen Konto: wie bei Server Actions neu laden, nichts eingespielt.
    if (result.code === 'ACCOUNT_CHANGED') { reloadAfterAccountChange(); return; }
    setFailure(result);
    requestAnimationFrame(() => form.querySelector<HTMLElement>('[role="alert"]')?.focus());
  }

  const link = buttonVariants({ variant: 'outline' });
  return (
    <Panel title={t('data')} description={t('exportHint')}>
      <div className="flex flex-wrap gap-2">
        <a href="/api/export" download className={link}>{t('export')}</a>
        <a href="/api/export.csv" download className={link}>{t('exportCsv')}</a>
        <a href="/api/photos.zip" download className={link}>{t('exportPhotos')}</a>
      </div>
      <form onSubmit={onSubmit} onChange={() => { setDone(null); setFailure(null); }} className="grid gap-3 border-t border-border/40 pt-4" noValidate>
        <FormAlert code={failure?.code} />
        <Field id="restore" label={t('restore')} hint={`${t('restoreHint')} ${t('restoreLimit', { size })}`}>
          <FileInput key={round} id="restore" accept="application/json,.json" describedBy="restore-hint" chooseLabel={t('restoreChoose')} emptyLabel={t('restoreNone')} />
        </Field>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="secondary" disabled={pending}>{pending ? t('restoreBusy') : t('restore')}</Button>
          {done && <StatusNote>{[t('restoreDone'), done.skipped && t('restoreSkipped', { count: done.skipped }), done.wishlistDropped && t('restoreWishlistDropped', { count: done.wishlistDropped })].filter(Boolean).join(' ')}</StatusNote>}
        </div>
      </form>
      {photos && photos.pending > 0 && <PhotoRestoreForm pending={photos.pending} discard={photos.discard} />}
    </Panel>
  );
}

/**
 * Zweiter Schritt des Wiederherstellens (Spec Bilder B4): das ZIP aus „Fotos (ZIP)“ hochladen. Wiederholbar; übernommen werden nur
 * Fotos, deren Posten noch keines hat. „Verwerfen“ lässt die offenen Fotos fallen.
 */
function PhotoRestoreForm({ pending: open, discard: scopedDiscard }: { pending: number; discard: ScopedAction<[], object> }) {
  const t = useTranslations('settings');
  const router = useRouter(); const scope = useFormScope(); const discard = useScopedAction(scopedDiscard);
  const [busy, setBusy] = useState(false); const [failure, setFailure] = useState<string | null>(null);
  const [done, setDone] = useState<{ restored: number; open: number } | null>(null);
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const file = event.currentTarget.querySelector<HTMLInputElement>('input[type="file"]')?.files?.[0];
    setFailure(null); setDone(null); if (!file) return;
    setBusy(true); const result = await uploadPhotoArchive(file, scope); setBusy(false);
    if (result.ok) { setDone({ restored: result.data.restored, open: result.data.open }); router.refresh(); return; }
    if (result.code === 'ACCOUNT_CHANGED') { reloadAfterAccountChange(); return; }
    setFailure(result.code);
  }
  return (
    <form onSubmit={onSubmit} className="grid gap-3 border-t border-border/40 pt-4" noValidate>
      <FormAlert code={failure} />
      <Field id="restore-photos" label={t('restorePhotos')} hint={t('restorePhotosHint', { count: open })}>
        <FileInput id="restore-photos" accept="application/zip,.zip" describedBy="restore-photos-hint" chooseLabel={t('restoreChoose')} emptyLabel={t('restoreNone')} />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="secondary" disabled={busy}>{busy ? t('restoreBusy') : t('restorePhotos')}</Button>
        <Button type="button" variant="outline" disabled={busy} onClick={async () => { const r = await discard(); if (r.ok) router.refresh(); else setFailure(r.code); }}>{t('restorePhotosDiscard')}</Button>
        {done && <StatusNote>{t('restorePhotosDone', { restored: done.restored, open: done.open })}</StatusNote>}
      </div>
    </form>
  );
}

/** Konto löschen (Spec §8.5) nur nach Eintippen des Worts und mit dem aktuellen Passwort; danach zur Anmeldung mit Hinweis. */
export function DeleteAccountForm({ action: scoped }: { action: Action }) {
  const action = useScopedAction(scoped);
  const t = useTranslations('settings');
  const router = useRouter();
  // Danach bleibt kein Formularentwurf des gelöschten Kontos im Browser.
  const { formRef, onSubmit, pending, failure } = useActionForm('account-delete', action, () => {
    discardBrowserDrafts();
    router.replace({ pathname: '/sign-in', query: { deleted: '1' } });
  });
  const fieldError = useFieldError(failure); const error = fieldError('confirm'); const passwordError = fieldError('password');
  return (
    <Card variant="row" className="py-4"><Disclosure summary={t('danger')}>
      <p className="my-3 text-small text-muted-foreground">{t('dangerBody')}</p>
      <form ref={formRef} onSubmit={onSubmit} className="grid gap-3 sm:max-w-sm" noValidate>
        <FormAlert code={failure && !failure.field ? failure.code : null} />
        <Field id="confirm-delete" label={t('dangerConfirm', { word: t('dangerWord') })} hint={t('dangerHint')} error={error}>
          <Input id="confirm-delete" name="confirm" autoComplete="off" autoCapitalize="characters" spellCheck={false} aria-invalid={!!error || undefined} aria-describedby={error ? 'confirm-delete-error' : 'confirm-delete-hint'} />
        </Field>
        <Field id="delete-password" label={t('dangerPassword')} error={passwordError}>
          <PasswordInput id="delete-password" invalid={!!passwordError} describedBy={passwordError ? 'delete-password-error' : undefined} />
        </Field>
        <div><Button type="submit" variant="destructive" disabled={pending}>{t('dangerButton')}</Button></div>
      </form>
    </Disclosure></Card>
  );
}
