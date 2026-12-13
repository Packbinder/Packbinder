import { setRequestLocale } from 'next-intl/server';
import { requirePageUser } from '@/app/_lib/session';
import { DataForms } from '@/components/app/account-settings';
import { getRuntime } from '@/core/runtime';
import { pendingPhotoRestore } from '@/core/exchange/photos';
import { discardPhotoRestoreAction } from '@/app/_lib/account-actions';
import type { Locale } from '@/i18n/routing';

// Tab „Daten“ (M5c1): Export als JSON, CSV und Fotos (ZIP), Wiederherstellen in ein leeres Konto, danach die Fotos (Spec Bilder B4).
export default async function DataPage({ params }: { params: Promise<{ locale: Locale }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const ctx = await requirePageUser(locale);
  return <DataForms maxBytes={getRuntime().config.restoreMaxBytes} photos={{ pending: pendingPhotoRestore(ctx), discard: discardPhotoRestoreAction }} />;
}
