import { getTranslations, setRequestLocale } from 'next-intl/server';
import * as admin from '@/app/_lib/admin-actions';
import { requireAdminPage } from '@/app/_lib/admin-page';
import { AdminIdeas } from '@/components/app/admin-ideas';
import { PageHeader } from '@/components/app/page-header';
import { ideasEnabled, listIdeas, listProposals } from '@/core/ideas/ideas';
import type { Locale } from '@/i18n/routing';

/** Unter-Tab „Ideen“ (Spec Umzug §4, Plan I2): Schalter, offene Vorschläge, Ideen mit Status, Texten und Zusammenlegen. */
export default async function AdminIdeasPage({ params }: { params: Promise<{ locale: Locale }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const ctx = await requireAdminPage(locale);
  const t = await getTranslations({ locale, namespace: 'ideas' });
  return (
    <>
      <PageHeader title={t('adminTitle')} description={<p className="max-w-prose">{t('adminLead')}</p>} />
      <AdminIdeas enabled={ideasEnabled()} proposals={await listProposals(ctx)} ideas={await listIdeas(ctx)}
        actions={{
          setEnabled: admin.setIdeasEnabledAction,
          approve: admin.approveProposalAction,
          reject: admin.rejectProposalAction,
          setStatus: admin.setIdeaStatusAction,
          setTopics: admin.setIdeaTopicsAction,
          setText: admin.setIdeaTextAction,
          merge: admin.mergeIdeasAction,
        }} />
    </>
  );
}
