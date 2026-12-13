import { Package } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import type { DownloadState } from '@/core/catalog/download-state';
import type { CurrentPackage } from '@/core/catalog/package-import';

/** Katalog-Paket in der Verwaltung (Plan M6 R1.5): Version, Herkunft und der letzte Download-Fehler; kein Schalter. */
export function CatalogPackageStatus({ packageOn, downloadOn, current, download }: { packageOn: boolean; downloadOn: boolean; current: Pick<CurrentPackage, 'version' | 'origin'> | null; download: DownloadState | null }) {
  const t = useTranslations('admin');
  const format = useFormatter();
  if (!packageOn) return <p className="text-small text-muted-foreground">{t('catalogPackageOff')}</p>;
  return (
    <div className="grid gap-3">
      <p className="flex flex-wrap items-center gap-1.5 text-small">
        <Package aria-hidden className="size-4 text-muted-foreground" />
        <span>{current ? t('catalogPackageVersion', { version: current.version, origin: t(current.origin === 'image' ? 'catalogOriginImage' : 'catalogOriginDownload') }) : t('catalogPackageNone')}</span>
        {!downloadOn && <span className="text-muted-foreground">{t('catalogDownloadOff')}</span>}
      </p>
      {downloadOn && download?.status === 'error' && download.error && (
        <Alert variant="info">
          <AlertTitle>{t('catalogDownloadErrorTitle')}</AlertTitle>
          <AlertDescription>{t('catalogDownloadError', { date: format.dateTime(new Date(download.at), { dateStyle: 'medium', timeStyle: 'short' }), code: download.error.code })}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}
