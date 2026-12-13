import { CircleAlert, LoaderCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Notice } from '@/components/ui/notice';
import type { SetupStatus } from '@/core/setup/state';
import { Link } from '@/i18n/navigation';
import { SetupRefresh } from './setup-refresh';

export type SetupProgressView =
  | { kind: 'catalog' | 'prices'; refresh: true }
  | { kind: 'failed'; step: 'catalog' | 'prices'; code: string; refresh: false };

/** Welcher Ladehinweis (Spec Erster Start §1): offen ohne oder mit Katalog, gescheitert mit Schritt und Code; fertig oder ohne Lauf keiner. */
export function setupProgressView(status: SetupStatus, catalogDone: boolean): SetupProgressView | null {
  if (status.bootstrap === 'pending' || status.bootstrap === 'running') return { kind: catalogDone ? 'prices' : 'catalog', refresh: true };
  if (status.bootstrap === 'failed') return { kind: 'failed', step: status.error?.step ?? 'catalog', code: status.error?.code ?? 'INTERNAL', refresh: false };
  return null;
}

/** Ladehinweis auf der Übersicht, nur für Admins; „Erneut versuchen“ bleibt in Verwaltung → Instanz. */
export function SetupProgress({ view }: { view: SetupProgressView }) {
  const t = useTranslations('overview');
  if (view.kind === 'failed') {
    return (
      <Notice as="div" role="alert" icon={CircleAlert} className="mb-4">
        <p>{t('setupFailed', { step: view.step, code: view.code })}{' '}
          <Link href="/settings/admin" className="font-normal underline underline-offset-4">{t('setupFailedLink')}</Link></p>
      </Notice>
    );
  }
  return (
    <Notice role="status" icon={LoaderCircle} className="mb-4">
      {t(view.kind === 'catalog' ? 'setupLoadingCatalog' : 'setupLoadingPrices')}
      {view.refresh && <SetupRefresh />}
    </Notice>
  );
}
