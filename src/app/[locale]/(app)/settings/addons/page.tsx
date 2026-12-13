import { ExternalLink, Puzzle } from 'lucide-react';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { setAddonEnabledAction } from '@/app/_lib/admin-actions';
import { requirePageUser } from '@/app/_lib/session';
import { AddonList } from '@/components/app/addon-list';
import { Section } from '@/components/app/page-header';
import { EmptyState } from '@/components/app/states';
import { Button } from '@/components/ui/button';
import { listAddons } from '@/core/addons/host';
import { getRuntime } from '@/core/runtime';
import type { Locale } from '@/i18n/routing';

/** Ideen und Wünsche sammelt das Projekt in GitHub Discussions (Spec §8.6, §10). */
const IDEAS_URL = 'https://github.com/frankfurth/packbinder/discussions';

/** Tab „Addons“ der Einstellungen (Spec §8.6, Entscheid Oliver 23.10.2026): v0.1 liefert keine Addons, dann ein leerer Zustand mit dem Link. */
export default async function AddonsPage({ params }: { params: Promise<{ locale: Locale }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const ctx = await requirePageUser(locale);
  const t = await getTranslations({ locale, namespace: 'addons' });
  const addons = listAddons(getRuntime().db);
  const ideas = <Button asChild variant="outline"><a href={IDEAS_URL} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden />{t('ideas')}</a></Button>;
  return (
    addons.length
      ? <Section id="addons" title={t('title')} actions={ideas}><AddonList addons={addons} toggle={ctx.role === 'admin' ? setAddonEnabledAction : undefined} /></Section>
      : <EmptyState icon={Puzzle} title={t('emptyTitle')} body={t('emptyBody')} action={ideas} />
  );
}
