'use client';

import { useTranslations } from 'next-intl';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { useAdminCall } from './admin-call';
import { FormAlert } from './form-alert';
import { useScopedAction, type ScopedAction } from './scoped-action';

type BootstrapView = { state: 'pending' | 'running' | 'done' | 'failed' | null; step: 'catalog' | 'prices' | null; code: string | null };

/**
 * Verwaltung → Instanz (Spec Preise §6): offener oder gescheiterter Bootstrap der Ersteinrichtung mit „Erneut versuchen“ und
 * der Hinweis „Neu: Preisumfang wählen“ bestehender Instanzen, bis ein Admin das Profil bestätigt.
 */
export function SetupNotices({ bootstrap, profileNotice, profile, retry: scopedRetry, keep: scopedKeep }: {
  bootstrap: BootstrapView; profileNotice: boolean; profile: string;
  retry: ScopedAction<[], object>; keep: ScopedAction<[], object>;
}) {
  const t = useTranslations('admin');
  const retry = useScopedAction(scopedRetry); const keep = useScopedAction(scopedKeep);
  const retryCall = useAdminCall(); const keepCall = useAdminCall();
  return (
    <>
      {bootstrap.state === 'failed' && (
        <Alert variant="destructive" className="mt-6 flex flex-col gap-3">
          <h2 className="flex items-center gap-2 font-semibold">{t('setupFailedTitle')}</h2>
          <p className="text-small">{t(bootstrap.step === 'prices' ? 'setupFailedPrices' : 'setupFailedCatalog', { code: bootstrap.code ?? 'INTERNAL' })}</p>
          <FormAlert code={retryCall.failure} />
          <div><Button type="button" disabled={retryCall.pending} onClick={() => void retryCall.run(() => retry())}>{t('setupRetry')}</Button></div>
        </Alert>
      )}
      {(bootstrap.state === 'pending' || bootstrap.state === 'running') && (
        <div role="status" className="mt-6 grid gap-1 rounded-xl bg-accent p-4 text-accent-foreground">
          <h2 className="font-semibold">{t('setupRunningTitle')}</h2>
          <p className="text-small">{t('setupRunningBody')}</p>
        </div>
      )}
      {profileNotice && (
        <div role="status" className="mt-6 grid gap-3 rounded-xl bg-accent p-4 text-accent-foreground">
          <h2 className="font-semibold">{t('profileNoticeTitle')}</h2>
          <p className="text-small">{t('profileNoticeBody', { profile })}</p>
          <FormAlert code={keepCall.failure} />
          <div><Button type="button" variant="outline" disabled={keepCall.pending} onClick={() => void keepCall.run(() => keep())}>{t('profileNoticeKeep', { profile })}</Button></div>
        </div>
      )}
    </>
  );
}
