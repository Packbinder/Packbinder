import { CheckCircle2 } from 'lucide-react';
import { gradeBadge } from '@/core/collection/grading';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { releaseOwnProductAction } from '@/app/_lib/collection-actions';
import { filterGames, gameOf, pick, pickName } from '@/app/_lib/collection-data';
import { openingSearchAction, type OpeningSearchHit } from '@/app/_lib/opening-actions';
import { assignPendingAction, choosePendingLanguageAction, discardPendingAction, pendingAsOwnProductAction } from '@/app/_lib/pending-actions';
import { requirePageUser } from '@/app/_lib/session';
import { PageHeader, Section } from '@/components/app/page-header';
import { HeldProductList, PendingList, type HeldView, type PendingView } from '@/components/app/pending-view';
import { canChooseLanguage } from '@/components/app/pending-lines';
import { PendingCsvImport } from '@/components/app/pending-csv';
import { Pager } from '@/components/app/entry-list';
import { EmptyState } from '@/components/app/states';
import { Button } from '@/components/ui/button';
import { getItem, getSet } from '@/core/catalog/read';
import { pendingOverview } from '@/core/collection/pending';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';

/**
 * Bestand → „Zu klären“ (Nachtrag Abgleich §2, K3; Spec Bestellungen §3): offene Zeilen aus dem Umzug, aus Bestellungen und aus Dateien (Spec CSV §1), dazu
 * zurückgehaltene eigene Produkte. Schreiben nur über die Actions der Schnittstelle (`pending-actions.ts`, `releaseOwnProductAction`);
 * Suche wie im Öffnen-Dialog.
 */
export default async function PendingPage({ params, searchParams }: { params: Promise<{ locale: Locale }>; searchParams: Promise<{ page?: string | string[] }> }) {
  const { locale } = await params;
  const { page } = await searchParams;
  setRequestLocale(locale);
  const ctx = await requirePageUser(locale);
  const t = await getTranslations({ locale, namespace: 'pending' });
  const tcat = await getTranslations({ locale, namespace: 'category' });
  const overview = await pendingOverview(ctx, { page: Number(Array.isArray(page) ? page[0] : page) || 1 });
  const category = (c: string | null) => (c ? (tcat.has(c as 'other') ? tcat(c as 'other') : c) : null);
  // Objekt, das der Import schon gefunden hat (Quell-Schlüssel, Set und Nummer): Der Dialog kommt damit vorbelegt, Bestätigen geht ohne Suche.
  const foundHit = async (itemId: string | null, kind: 'card' | 'sealed', game: NonNullable<ReturnType<typeof gameOf>> | null): Promise<OpeningSearchHit | null> => {
    const item = itemId && game ? await getItem(itemId) : null;
    if (!item || !game || item.kind !== kind) return null;
    const set = item.setId ? await getSet(item.setId) : null;
    return { id: item.id, kind, own: false, name: pickName({ en: item.nameEn, de: item.nameDe }, locale), category: item.category, set: set?.code ?? null, number: item.number,
      languages: item.languages?.length ? item.languages : game.languages,
      variants: (item.variants ?? []).map(id => ({ id, label: pick(game.variants.find(v => v.id === id)?.names ?? { de: id, en: id }, locale) })) };
  };
  const rows: PendingView[] = await Promise.all(overview.rows.map(async row => {
    const game = row.gameId ? gameOf(row.gameId) : null;
    const variant = row.variant ? game?.variants.find(v => v.id === row.variant) : undefined;
    return { id: row.id, name: row.name, kind: row.kind, gameId: game ? row.gameId : null, game: game ? pick(game.names, locale) : t('unknownGame'),
      set: row.setName, number: row.number, variant: row.variant, variantLabel: variant ? pick(variant.names, locale) : row.variant, variantHint: row.variantHint,
      language: row.language, condition: row.condition, quantity: row.quantity, purchaseMinor: row.purchaseMinor, purchaseCurrency: row.purchaseCurrency,
      purchaseDate: row.purchaseDate, note: row.note,
      status: row.status, statusAt: row.statusAt, reason: row.reason, fromOpening: row.openedFromEntryId !== null,
      category: category(row.category), grade: row.gradeCompany && row.gradeLabel ? gradeBadge(row.gradeCompany, row.gradeLabel) : null,
      languages: game?.languages ?? [], chooseLanguage: canChooseLanguage(row) && !!game, found: await foundHit(row.itemId, row.kind, game ?? null) };
  }));
  const held: HeldView[] = overview.heldOwnProducts.map(p => {
    const game = gameOf(p.gameId);
    return { id: p.id, name: p.name, game: game ? pick(game.names, locale) : p.gameId, category: category(p.category) };
  });
  return (
    <>
      <PageHeader title={t('title')} description={overview.count > 0 ? t('lead') : undefined} />
      <PendingCsvImport games={filterGames(locale)} />
      {overview.count === 0 ? (
        <EmptyState icon={CheckCircle2} title={t('emptyTitle')} body={t('emptyBody')}
          action={<Button asChild variant="outline"><Link href="/collection">{t('back')}</Link></Button>} />
      ) : (
        <>
          {rows.length > 0 && (
            <Section id="pending-rows" title={t('rowsTitle')}>
              <PendingList rows={rows} actions={{ assign: assignPendingAction, chooseLanguage: choosePendingLanguageAction, asOwn: pendingAsOwnProductAction,
                discard: discardPendingAction, search: openingSearchAction }} />
              {overview.pages > 1 && <Pager from={(overview.page - 1) * overview.pageSize + 1} to={(overview.page - 1) * overview.pageSize + rows.length} total={overview.total}
                prevHref={overview.page > 1 ? { pathname: '/collection/pending', query: { page: String(overview.page - 1) } } : null}
                nextHref={overview.page < overview.pages ? { pathname: '/collection/pending', query: { page: String(overview.page + 1) } } : null} />}
            </Section>
          )}
          {held.length > 0 && (
            <Section id="pending-held" title={t('heldTitle')} description={t('heldLead')}>
              <HeldProductList products={held} release={releaseOwnProductAction} />
            </Section>
          )}
        </>
      )}
    </>
  );
}
