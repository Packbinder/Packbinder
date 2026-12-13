import { getTranslations, setRequestLocale } from 'next-intl/server';
import { Plus } from 'lucide-react';
import { requireAdminPage } from '@/app/_lib/admin-page';
import { ComponentGallery } from '@/components/app/component-gallery';
import { PageHeader } from '@/components/app/page-header';
import { CardList } from '@/components/app/entry-list';
import { Button } from '@/components/ui/button';
import type { Locale } from '@/i18n/routing';

export default async function ComponentsPage({ params }: { params: Promise<{ locale: Locale }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  await requireAdminPage(locale);
  const t = await getTranslations({ locale, namespace: 'gallery' });
  // Dieselbe Server-Komponente wie im Bestand; keine zusätzlichen Daten oder Actions für die Probe.
  const entryExample = <CardList caption={t('sample')} rows={[{
    id: 'gallery', game: t('sample'), language: 'DE', quantity: 1, set: t('sample'), setCode: 'TEST', number: '1',
    name: t('longName'), variant: t('sample'), condition: 'NM', purchaseCurrency: 'EUR', costMinor: null,
    values: [{ currency: 'EUR', valueMinor: 12345678900, differenceMinor: null, basis: 'market' }],
    actions: Array.from({ length: 8 }, (_, index) => <Button key={index} variant="quiet" size="icon-sm" disabled aria-label={t('action', { number: index + 1 })}><Plus aria-hidden /></Button>),
  }]} />;
  return <><PageHeader title={t('title')} /><ComponentGallery entryExample={entryExample} /></>;
}
