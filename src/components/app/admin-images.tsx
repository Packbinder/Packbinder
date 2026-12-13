'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Card } from '@/components/ui/card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { useRouter } from '@/i18n/navigation';
import { useAdminCall } from './admin-call';
import { SwitchRow } from './admin-instance';
import { FormAlert } from './form-alert';
import { ConfirmDialog } from './dialogs';
import { useSize } from './admin-prices';
import { ItemImage } from './item-image';
import { useScopedAction, type ScopedAction } from './scoped-action';

export type AdminImageSource = { id: string; attribution: { de: string; en: string }; notice: { de: string; en: string } | null; enabled: boolean };
/**
 * Bilder der Instanz (Spec Bilder B2): `Bilder: aus | an` mit Hinweis, je Quelle ein Schalter, Größe der Kopien, Grund bei zu
 * wenig Freiplatz und „Bilder löschen“ mit Rückfrage und Größe. Eigene und freigegebene Fotos bleiben beim Löschen.
 */
export function AdminImages({ state, setEnabled, setSource, remove, shared, removeShared, replacements = [], decideReplacement }: {
  state: { enabled: boolean; bytes: number; maxMb: number | null; sources: AdminImageSource[]; lowSpace: { freeBytes: number; minFreeMb: number } | null };
  setEnabled: ScopedAction<[boolean], object>; setSource: ScopedAction<[string, boolean], object>; remove: ScopedAction<[], object>;
  /** Freigegebene Fotos (Spec Bilder B1d (1)), neueste zuerst; der Admin kann sie entfernen. */
  replacements?: { id: string; itemId: string; name: string }[]; decideReplacement?: ScopedAction<[string, boolean], object>;
  shared?: { total: number; rows: { itemId: string; name: string }[] }; removeShared?: ScopedAction<[string], object>;
}) {
  const t = useTranslations('admin');
  const locale = useLocale() === 'de' ? 'de' : 'en';
  const size = useSize(); const router = useRouter();
  const enable = useScopedAction(setEnabled); const source = useScopedAction(setSource); const removeAll = useScopedAction(remove);
  const unshare = useScopedAction(removeShared ?? (async () => ({ ok: true as const, data: {} })));
  const decide = useScopedAction(decideReplacement ?? (async () => ({ ok: true as const, data: {} })));
  const { run, pending, failure } = useAdminCall();
  const [open, setOpen] = useState(false);
  return (
    <div className="grid gap-3">
      <p className="text-small text-muted-foreground">{t('imagesHint')}</p>
      {state.lowSpace && (
        <Alert variant="info">
          <AlertTitle>{t('imagesLowSpaceTitle')}</AlertTitle>
          <AlertDescription>{t('imagesLowSpace', { free: size(state.lowSpace.freeBytes), min: size(state.lowSpace.minFreeMb * 1024 * 1024) })}</AlertDescription>
        </Alert>
      )}
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <SwitchRow id="images-enabled" label={t('images')} checked={state.enabled} onChange={async value => { const r = await enable(value); router.refresh(); return r; }} />
      </ul>
      {state.enabled && (
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2" aria-label={t('imagesSources')}>
          {state.sources.map(s => (
            <SwitchRow key={s.id} id={`image-source-${s.id}`} label={s.attribution[locale]} checked={s.enabled} onChange={value => source(s.id, value)}
              note={s.notice && <span className="text-note text-muted-foreground">{s.notice[locale]}</span>} />
          ))}
        </ul>
      )}
      <Card variant="row" className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <span className="text-small text-muted-foreground">{state.maxMb === null ? t('imagesSize', { size: size(state.bytes) }) : t('imagesSizeLimit', { size: size(state.bytes), limit: size(state.maxMb * 1024 * 1024) })}</span>
        <ConfirmDialog open={open} onOpenChange={setOpen} trigger={<Button variant="outline" size="sm" disabled={!state.bytes}>{t('imagesDelete')}</Button>}
          onSubmit={event => { event.preventDefault(); void run(() => removeAll(), () => { setOpen(false); router.refresh(); }); }} pending={pending} failure={failure} variant="destructive"
          title={t('imagesDeleteTitle')} body={t('imagesDeleteBody', { size: size(state.bytes) })} submit={t('imagesDeleteConfirm')} />
      </Card>
      {replacements.length > 0 && <div className="grid gap-2">
        <h3 className="text-small font-normal">{t('photoReplacements')}</h3>
        <ul className="grid gap-2">{replacements.map(row => <Card as="li" key={row.id} variant="row" className="grid gap-3 py-4">
          <p className="font-normal">{row.name}</p>
          <div className="flex flex-wrap gap-4">
            <div><p className="text-small">{t('photoCurrent')}</p><ItemImage src={`/api/images/catalog/${encodeURIComponent(row.itemId)}/small`} alt={row.name} kind="sealed" /></div>
            <div><p className="text-small">{t('photoProposed')}</p><ItemImage src={`/api/images/release/${encodeURIComponent(row.id)}`} alt={row.name} kind="sealed" /></div>
          </div>
          <div className="flex flex-wrap gap-2">{[true, false].map(accept => <Button key={String(accept)} variant="outline" disabled={pending}
            onClick={() => void run(() => decide(row.id, accept), () => router.refresh())}>{t(accept ? 'photoReplace' : 'photoReject')}</Button>)}</div>
        </Card>)}</ul><FormAlert code={failure} />
      </div>}
      {shared && (
        <div className="grid gap-2">
          <h3 className="text-small font-normal">{t('sharedPhotos', { count: shared.total })}</h3>
          {!shared.rows.length ? <p className="text-small text-muted-foreground">{t('sharedPhotosEmpty')}</p> : (
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {shared.rows.map(row => (
                <Card as="li" variant="row" key={row.itemId} className="flex items-center gap-3 px-4 py-3">
                  <ItemImage src={`/api/images/catalog/${encodeURIComponent(row.itemId)}/small`} alt={row.name} kind="sealed" />
                  <span className="min-w-0 flex-1 truncate text-small font-normal">{row.name}</span>
                  <Button variant="outline" size="sm" disabled={pending} aria-label={t('sharedPhotoRemoveFor', { name: row.name })}
                    onClick={() => void run(() => unshare(row.itemId), () => router.refresh())}>{t('sharedPhotoRemove')}</Button>
                </Card>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
