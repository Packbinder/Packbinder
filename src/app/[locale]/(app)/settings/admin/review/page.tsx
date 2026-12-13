import { getTranslations, setRequestLocale } from 'next-intl/server';
import * as admin from '@/app/_lib/admin-actions';
import { correctionFieldLabels } from '@/app/_lib/catalog-correction';
import { AdminCorrections } from '@/components/app/catalog-correction';
import { gameNameIn, pageParam, requireAdminPage, type Search } from '@/app/_lib/admin-page';
import { gameOf, pick, pickName } from '@/app/_lib/collection-data';
import { ConfirmedList, UnclassifiedList, type ConfirmedRow, type UnclassifiedRow } from '@/components/app/admin-catalog';
import { Pager } from '@/components/app/entry-list';
import { Section } from '@/components/app/page-header';
import { listSets } from '@/core/catalog/read';
import { ADMIN_PAGE_SIZE, adminCorrectionProposals, listCatalogCorrections, listConfirmed, listUnclassified } from '@/core/collection/confirm';
import type { Locale } from '@/i18n/routing';

/**
 * Unter-Tab „Prüflisten“: „noch nicht eingeordnet“ über alle Spiele mit Freigabe und „bestätigt“, je 50 Einträge je Seite; dazu offene
 * Korrekturvorschläge (verwerfen) und bestätigte Korrekturen (zurücknehmen, Spec Katalog korrigieren §3).
 */
export default async function AdminReviewPage({ params, searchParams }: { params: Promise<{ locale: Locale }>; searchParams: Search }) {
  const { locale } = await params;
  const search = await searchParams;
  setRequestLocale(locale);
  const ctx = await requireAdminPage(locale);
  const t = await getTranslations({ locale, namespace: 'admin' });
  const tc = await getTranslations({ locale, namespace: 'category' });
  const ta = await getTranslations({ locale, namespace: 'add' });
  const tk = await getTranslations({ locale, namespace: 'correction' });
  const gameName = gameNameIn(locale);
  const category = (value: string | null) => (value && tc.has(value as 'other') ? tc(value as 'other') : null);
  const setCodes = new Map<string, { id: string; label: string }[]>();
  const setsOf = async (gameId: string) => {
    if (!setCodes.has(gameId)) setCodes.set(gameId, (await listSets(gameId)).map(s => ({ id: s.id, label: `${s.code} · ${locale === 'de' ? s.nameDe ?? s.nameEn : s.nameEn}` })));
    return setCodes.get(gameId)!;
  };
  const setCode = async (gameId: string, setId: string | null) => (setId ? (await setsOf(gameId)).find(s => s.id === setId)?.label.split(' · ')[0] ?? null : null);
  const detail = async (row: { gameId: string; kind: string; category: string | null; setId: string | null; number: string | null }) =>
    [gameName(row.gameId), ta(row.kind === 'card' ? 'card' : 'sealed'), category(row.category), [await setCode(row.gameId, row.setId), row.number].filter(Boolean).join(' ')].filter(Boolean).join(', ');

  const unclassified = await listUnclassified(ctx, { page: pageParam(search.open) });
  const unclassifiedRows: UnclassifiedRow[] = [];
  for (const p of unclassified.ownProducts) {
    unclassifiedRows.push({ id: p.id, subjectKind: 'own_product', kind: p.kind === 'card' ? 'card' : 'sealed', name: p.name, game: gameName(p.gameId),
      detail: await detail(p), confirmations: p.confirmations, missing: [] });
  }
  for (const c of unclassified.candidates) {
    const game = gameOf(c.gameId);
    const completable = c.kind === 'card' && c.missing.some(m => m === 'set' || m === 'number' || m === 'variants');
    unclassifiedRows.push({ id: c.id, subjectKind: 'candidate', kind: c.kind === 'card' ? 'card' : 'sealed', name: c.name, game: gameName(c.gameId),
      detail: await detail(c), confirmations: c.confirmations, missing: c.missing,
      ...(completable && game ? { complete: { setId: c.setId, number: c.number ?? '', variants: c.variants, sets: await setsOf(c.gameId),
        variantOptions: game.variants.map(v => ({ id: v.id, label: pick(v.names, locale) })) } } : {}) });
  }
  const confirmed = await listConfirmed(ctx, { page: pageParam(search.confirmed) });
  const confirmedRows: ConfirmedRow[] = await Promise.all(confirmed.rows.map(async c => ({
    id: c.id, subjectKind: c.subjectKind, kind: c.kind === 'card' ? 'card' as const : 'sealed' as const, name: c.name, game: gameName(c.gameId),
    detail: await detail(c), confirmations: c.confirmations, merged: c.state === 'merged', retired: c.itemStatus === 'retired', itemId: c.itemId })));
  const fieldLabel = await correctionFieldLabels(locale);
  const proposals = (await adminCorrectionProposals(ctx)).map(p => ({ id: p.id, name: pickName({ en: p.name, de: p.nameDe }, locale), game: gameName(p.gameId), field: p.field, fieldLabel: fieldLabel(p.gameId, p.field),
    current: p.current, value: p.value, note: p.note, needsAdmin: p.needsAdmin }));
  const corrections = await listCatalogCorrections(ctx, { page: pageParam(search.corrections) });
  const pages = { open: unclassified.page, confirmed: confirmed.page, corrections: corrections.page };
  return (
    <>
      <Section id="unclassified" title={t('unclassified')} description={t('unclassifiedLead')}>
        <UnclassifiedList rows={unclassifiedRows} actions={{ approve: admin.approveAction, reject: admin.rejectAction, complete: admin.completeCandidateAction }} />
        <ListPager list={unclassified} param="open" pages={pages} label={t('unclassifiedPages')} />
      </Section>
      <Section id="confirmed" title={t('confirmed')} description={t('confirmedLead')}>
        <ConfirmedList rows={confirmedRows} actions={{ revoke: admin.revokeAction, retire: admin.retireAction }} />
        <ListPager list={confirmed} param="confirmed" pages={pages} label={t('confirmedPages')} />
      </Section>
      <AdminCorrections proposals={proposals} actions={{ reject: admin.rejectCorrectionAction, revert: admin.revertCorrectionAction }}
        corrections={corrections.rows.map(c => ({ key: `${c.itemId}\t${c.field}`, itemId: c.itemId, field: c.field, name: pickName({ en: c.name, de: c.nameDe }, locale), game: gameName(c.gameId), fieldLabel: fieldLabel(c.gameId, c.field),
          value: c.value, sourceValue: c.sourceValue }))} />
      <ListPager list={corrections} param="corrections" pages={pages} label={tk('adminPages')} />
    </>
  );
}

/** Blättern einer Admin-Liste (50 je Seite, serverseitig); die Seiten der anderen Listen bleiben erhalten. */
function ListPager({ list, param, pages, label }: { list: { total: number; page: number; pages: number }; param: 'open' | 'confirmed' | 'corrections'; pages: Record<'open' | 'confirmed' | 'corrections', number>; label: string }) {
  if (list.total <= ADMIN_PAGE_SIZE) return null;
  const hash = { open: 'unclassified', confirmed: 'confirmed', corrections: 'corrections-confirmed' }[param];
  const href = (page: number) => ({ pathname: '/settings/admin/review' as const, query: { ...pages, [param]: page }, hash });
  const from = Math.min((list.page - 1) * ADMIN_PAGE_SIZE + 1, list.total);
  return <Pager label={label} from={from} to={Math.min(list.page * ADMIN_PAGE_SIZE, list.total)} total={list.total}
    prevHref={list.page > 1 ? href(list.page - 1) : null} nextHref={list.page < list.pages ? href(list.page + 1) : null} />;
}
