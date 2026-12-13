import { Hourglass } from 'lucide-react';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { confirmAction, confirmPhotoReleaseAction } from '@/app/_lib/add-actions';
import { gameOf, pick, pickName } from '@/app/_lib/collection-data';
import { requirePageUser } from '@/app/_lib/session';
import { confirmCorrectionAction } from '@/app/_lib/correction-actions';
import { correctionFieldLabels } from '@/app/_lib/catalog-correction';
import { CorrectionReviewList } from '@/components/app/catalog-correction';
import { PageHeader } from '@/components/app/page-header';
import { PhotoReleaseList, ReviewList, type ReviewRow } from '@/components/app/review-list';
import { EmptyState } from '@/components/app/states';
import { getSet } from '@/core/catalog/read';
import { listCorrectionProposals, listPhotoReleases, listUnconfirmed, reviewState } from '@/core/collection/confirm';
import type { Locale } from '@/i18n/routing';

/**
 * Menüpunkt „Prüfen“ (Spec §6 und §8.1, Entscheid Oliver 23.10.2026): berechtigte Konten sehen offene Einträge ihrer Spiele.
 * Nicht berechtigte sehen statt einer Fehlerseite, wann sie mitprüfen dürfen, mit dem eigenen Stand und ohne fremde Zahlen.
 */
export default async function ReviewPage({ params }: { params: Promise<{ locale: Locale }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const ctx = await requirePageUser(locale);
  const t = await getTranslations({ locale, namespace: 'review' });
  const state = await reviewState(ctx);
  if (!state.eligible) {
    return (
      <>
        <PageHeader title={t('title')} />
        <EmptyState icon={Hourglass} title={t('notYetTitle')}
          body={<>{t('notYetBody', { days: state.minAgeDays, entries: state.minEntries })} {t('progress', { daysLeft: state.daysLeft, entries: state.entries, minEntries: state.minEntries })}</>} />
      </>
    );
  }
  const tc = await getTranslations({ locale, namespace: 'category' });
  const fieldLabel = await correctionFieldLabels(locale);
  const rows: ReviewRow[] = await Promise.all((await listUnconfirmed(ctx)).map(async row => {
    const game = gameOf(row.gameId);
    return { id: row.id, subjectKind: row.subjectKind, kind: row.kind === 'card' ? 'card' : 'sealed', name: row.name, game: game ? pick(game.names, locale) : row.gameId,
      category: row.category && tc.has(row.category as 'other') ? tc(row.category as 'other') : null, categoryId: row.category,
      set: row.setId ? (await getSet(row.setId))?.code ?? null : null, number: row.number, releaseDate: row.releaseDate };
  }));
  return (
    <>
      <PageHeader title={t('title')} description={<p className="max-w-prose">{t('lead')}</p>} />
      <ReviewList rows={rows} confirm={confirmAction} />
      <PhotoReleaseList confirm={confirmPhotoReleaseAction} rows={(await listPhotoReleases(ctx)).map(r => ({ id: r.id, name: r.name, game: pick(gameOf(r.gameId)?.names ?? { de: r.gameId, en: r.gameId }, locale),
        category: r.category && tc.has(r.category as 'other') ? tc(r.category as 'other') : null, categoryId: r.category, kind: r.kind }))} />
      <CorrectionReviewList confirm={confirmCorrectionAction} rows={(await listCorrectionProposals(ctx)).map(r => ({ id: r.id, name: pickName({ en: r.name, de: r.nameDe }, locale), game: pick(gameOf(r.gameId)?.names ?? { de: r.gameId, en: r.gameId }, locale),
        field: r.field, fieldLabel: fieldLabel(r.gameId, r.field), current: r.current, value: r.value, note: r.note }))} />
    </>
  );
}
