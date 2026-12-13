'use client';
import { Camera, Upload } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, type ChangeEvent } from 'react';
import { Button } from '@/components/ui/button';
import { DialogHeading } from '@/components/ui/dialog';
import { CheckInput } from '@/components/ui/radio';
import { useRouter } from '@/i18n/navigation';
import { TriggerDialog } from './dialogs';
import { FormAlert } from './form-alert';
import { useFormScope } from './form-scope';
import { toWebp, uploadPhoto } from './photo-upload';
import { reloadAfterAccountChange, useScopedAction, type ScopedAction } from './scoped-action';

/**
 * „Foto hinzufügen“ an einem eigenen Posten (Spec Bilder B4): der Browser verkleinert und schreibt WebP ohne EXIF, der Server
 * prüft erneut. Ein vorhandenes Foto lässt sich ersetzen oder entfernen.
 */
export function EntryPhoto({ entryId, name, has, remove: scopedRemove, release }: { entryId: string; name: string; has: boolean; remove: ScopedAction<[string], object>;
  /** Sealed mit Katalogobjekt (Spec Bilder B1d (1)): Antrag auf Freigabe als Katalogbild, mit offenem Antrag nur der Hinweis. */
  release?: { pending: boolean; action: ScopedAction<[string, boolean], object> } }) {
  const t = useTranslations('collection');
  const router = useRouter(); const scope = useFormScope(); const remove = useScopedAction(scopedRemove);
  const requestRelease = useScopedAction(release?.action ?? (async () => ({ ok: true as const, data: {} })));
  const [rights, setRights] = useState(false);
  const [open, setOpen] = useState(false); const [pending, setPending] = useState(false); const [failure, setFailure] = useState<string | null>(null);
  async function finish(result: { ok: boolean; code?: string }) {
    setPending(false);
    if (result.ok) { setOpen(false); router.refresh(); return; }
    if (result.code === 'ACCOUNT_CHANGED') { reloadAfterAccountChange(); return; }
    setFailure(result.code ?? 'unknown');
  }
  async function onFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]; event.target.value = ''; if (!file) return;
    setPending(true); setFailure(null);
    let webp: Blob | null = null;
    try { webp = await toWebp(file); } catch { webp = null; }
    if (!webp) { setPending(false); setFailure('PHOTO_UNREADABLE'); return; }
    await finish(await uploadPhoto(entryId, webp, scope));
  }
  return (
    <TriggerDialog open={open} onOpenChange={value => { setOpen(value); setFailure(null); }}
      trigger={<Button variant="quiet" size="icon-sm" aria-label={t(has ? 'photoChangeFor' : 'photoAddFor', { name })}><Camera aria-hidden /></Button>}>
        <DialogHeading title={t(has ? 'photoChange' : 'photoAdd')} body={t('photoHint')} />
        <FormAlert code={failure} />
        <div className="flex flex-wrap gap-2">
          <label className="inline-flex">
            <input type="file" accept="image/*" className="peer sr-only" disabled={pending} onChange={onFile} />
            <span className="inline-flex cursor-pointer items-center gap-2 rounded-md bg-primary px-4 py-2 text-small font-normal text-primary-foreground peer-focus-visible:ring-[3px] peer-focus-visible:ring-ring peer-disabled:opacity-50">
              <Upload aria-hidden className="size-4" />{pending ? t('photoBusy') : t('photoChoose')}
            </span>
          </label>
          {has && <Button type="button" variant="outline" disabled={pending} onClick={async () => { setPending(true); setFailure(null); await finish(await remove(entryId)); }}>{t('photoRemove')}</Button>}
        </div>
        {has && release && (release.pending
          ? <p role="status" className="text-small text-muted-foreground">{t('photoReleasePending')}</p>
          : (
            <div className="grid gap-2 border-t border-border/40 pt-3">
              <p className="text-small text-muted-foreground">{t('photoReleaseHint')}</p>
              <label className="flex items-start gap-2 text-small">
                <CheckInput checked={rights} onChange={e => setRights(e.target.checked)} className="mt-0.5" />
                <span>{t('photoReleaseRights')}</span>
              </label>
              <div><Button type="button" variant="secondary" disabled={pending || !rights} onClick={async () => { setPending(true); setFailure(null); await finish(await requestRelease(entryId, rights)); }}>{t('photoRelease')}</Button></div>
            </div>
          ))}
    </TriggerDialog>
  );
}
