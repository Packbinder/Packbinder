import { LegalPage } from '@/app/_lib/legal-page';
import type { Locale } from '@/i18n/routing';

export default function ImprintPage({ params }: { params: Promise<{ locale: Locale }> }) {
  return <LegalPage params={params} kind="imprint" />;
}
