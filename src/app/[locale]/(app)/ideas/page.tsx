import { Lightbulb } from 'lucide-react';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { connection } from 'next/server';
import * as ideas from '@/app/_lib/idea-actions';
import { requirePageUser } from '@/app/_lib/session';
import { IdeasList } from '@/components/app/idea-view';
import { PageHeader } from '@/components/app/page-header';
import { EmptyState } from '@/components/app/states';
import { ideasEnabled, listIdeas, ownProposals } from '@/core/ideas/ideas';
import { getRuntime } from '@/core/runtime';
import type { Locale } from '@/i18n/routing';

/** Seite „Ideen“ (Spec Umzug §4, Plan I2): nur angemeldet, nur bei eingeschaltetem Schalter; sonst ein Hinweis. */
export default async function IdeasPage({ params }: { params: Promise<{ locale: Locale }> }) {
  // Der Schalter steht zur Laufzeit in der Datenbank, nicht beim Bauen; zuerst dynamisch machen.
  await connection();
  const { locale } = await params;
  setRequestLocale(locale);
  const ctx = await requirePageUser(locale);
  const t = await getTranslations({ locale, namespace: 'ideas' });
  const te = await getTranslations({ locale, namespace: 'errors' });
  if (!ideasEnabled(getRuntime().db)) {
    return (
      <>
        <PageHeader title={t('title')} />
        <EmptyState icon={Lightbulb} title={t('title')} body={te('IDEAS_DISABLED')} />
      </>
    );
  }
  return (
    <>
      <PageHeader title={t('title')} description={<p className="max-w-prose">{t('lead')}</p>} />
      <IdeasList ideas={await listIdeas(ctx)} proposals={await ownProposals(ctx)} actions={{ vote: ideas.voteIdeaAction, unvote: ideas.unvoteIdeaAction, propose: ideas.proposeIdeaAction }} />
    </>
  );
}
