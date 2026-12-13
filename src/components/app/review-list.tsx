'use client';
import { ClipboardCheck } from 'lucide-react';
import { ItemImage } from './item-image';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { ActionResult } from '@/app/_lib/errors';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { StatusNote } from '@/components/ui/status-note';
import { useRouter } from '@/i18n/navigation';
import { FormAlert } from './form-alert';
import { Section } from './page-header';
import { useScopedAction, type ScopedAction } from './scoped-action';
import { EmptyState } from './states';

export type ReviewOutcomeKind = 'promoted' | 'merged' | 'needs-admin' | 'recorded';
/** Ein Eintrag zum Prüfen (Spec §6): nur, was angelegt wurde; nie Eigentümer, Nutzer-IDs oder Quellen-URLs. */
export type ReviewRow = {
  id: string; subjectKind: 'own_product' | 'candidate'; kind: 'card' | 'sealed'; name: string; game: string;
  category: string | null; set: string | null; number: string | null; releaseDate: string | null;
  /** Kleines Bild neben dem Treffer (Spec Bilder B3); ohne Bild der Platzhalter je Art und Kategorie. */
  image?: string | null; categoryId?: string | null;
};
type Confirm = ScopedAction<[subject: { kind: ReviewRow['subjectKind']; id: string }], { outcome: ReviewOutcomeKind }>;

const OUTCOME_KEYS = { promoted: 'outcomePromoted', merged: 'outcomeMerged', 'needs-admin': 'outcomeNeedsAdmin', recorded: 'outcomeRecorded' } as const;

export function ReviewOutcome({ outcome }: { outcome: ReviewOutcomeKind }) {
  const t = useTranslations('add');
  return <StatusNote layout="block">{t(OUTCOME_KEYS[outcome])}</StatusNote>;
}

function ReviewItem({ row, confirm: scopedConfirm }: { row: ReviewRow; confirm: Confirm }) {
  const confirm = useScopedAction(scopedConfirm);
  const t = useTranslations('add');
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<ReviewOutcomeKind | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const name = row.name || t('reviewNoName');
  const detail = [row.game, row.category, [row.set, row.number].filter(Boolean).join(' '), row.releaseDate].filter(Boolean).join(', ');

  async function onConfirm() {
    setPending(true); setFailure(null);
    let result: ActionResult<{ outcome: ReviewOutcomeKind }>;
    try { result = await confirm({ kind: row.subjectKind, id: row.id }); }
    catch { result = { ok: false, code: 'unknown' }; }
    setPending(false);
    // Kein Neuladen: der Eintrag bleibt mit seiner Ergebnis-Meldung stehen, bis die Seite neu aufgerufen wird.
    if (result.ok) { setOutcome(result.data.outcome); return; }
    if (result.code === 'UNAUTHORIZED') {
      router.replace({ pathname: '/sign-in', query: { next: window.location.pathname + window.location.search, expired: '1' } });
      return;
    }
    setFailure(result.code);
  }

  return (
    <Card as="li" variant="outlined" className="grid gap-3 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <ItemImage src={row.image} alt={name} kind={row.kind} category={row.categoryId} />
        <div className="grid min-w-0 flex-1 gap-0.5">
          <p className="font-semibold">{name}</p>
          <p className="text-small text-muted-foreground">{detail}</p>
        </div>
        <Badge variant="outline">{t(row.kind === 'card' ? 'card' : 'sealed')}</Badge>
      </div>
      {outcome ? <ReviewOutcome outcome={outcome} /> : (
        <Button variant="secondary" className="w-full sm:w-fit" disabled={pending} onClick={onConfirm} aria-label={t('confirmLabel', { name })}>
          {t('confirm')}
        </Button>
      )}
      <FormAlert code={failure} />
    </Card>
  );
}

/** Reiter „Prüfen“ (Plan M5, B2a): Bestätigen über die Server Action, Ergebnis je Eintrag. */
export function ReviewList({ rows, confirm }: { rows: ReviewRow[]; confirm: Confirm }) {
  const t = useTranslations('add');
  if (!rows.length) return <EmptyState icon={ClipboardCheck} title={t('reviewEmpty')} />;
  return <ul aria-label={t('reviewList')} className="grid gap-3">{rows.map(row => <ReviewItem key={`${row.subjectKind}-${row.id}`} row={row} confirm={confirm} />)}</ul>;
}

/** Ein Antrag auf Fotofreigabe (Spec Bilder B1d (1)): Foto, Produkt und „Foto freigeben“; nie das Konto dahinter. */
export type PhotoReleaseRow = { id: string; name: string; game: string; category: string | null; categoryId: string | null; kind?: 'card' | 'sealed' };
function PhotoReleaseItem({ row, confirm: scoped }: { row: PhotoReleaseRow; confirm: ScopedAction<[id: string], { outcome: 'shared' | 'needs-admin' }> }) {
  const t = useTranslations('review');
  const confirm = useScopedAction(scoped);
  const [pending, setPending] = useState(false); const [done, setDone] = useState<'shared' | 'needs-admin' | null>(null); const [failure, setFailure] = useState<string | null>(null);
  return (
    <Card as="li" variant="outlined" className="grid gap-3 p-5">
      <div className="flex flex-wrap items-start gap-3">
        <ItemImage src={`/api/images/release/${encodeURIComponent(row.id)}`} alt={row.name} kind={row.kind ?? 'sealed'} category={row.categoryId} size="large" className="w-32 max-w-32" />
        <div className="grid min-w-0 flex-1 gap-0.5">
          <p className="font-semibold">{row.name}</p>
          <p className="text-small text-muted-foreground">{[row.game, row.category].filter(Boolean).join(', ')}</p>
        </div>
      </div>
      {done ? <StatusNote layout="block">{t(done === 'shared' ? 'photoShared' : 'photoNeedsAdmin')}</StatusNote> : (
        <Button variant="secondary" className="w-full sm:w-fit" disabled={pending} aria-label={t('photoConfirmFor', { name: row.name })}
          onClick={async () => { setPending(true); setFailure(null); const result = await confirm(row.id); setPending(false); if (result.ok) setDone(result.data.outcome); else setFailure(result.code); }}>
          {t('photoConfirm')}
        </Button>
      )}
      <FormAlert code={failure} />
    </Card>
  );
}
export function PhotoReleaseList({ rows, confirm }: { rows: PhotoReleaseRow[]; confirm: ScopedAction<[id: string], { outcome: 'shared' | 'needs-admin' }> }) {
  const t = useTranslations('review');
  if (!rows.length) return null;
  return (
    <Section id="photo-releases" title={t('photosTitle')} description={t('photosLead')}>
      <ul className="grid gap-3">{rows.map(row => <PhotoReleaseItem key={row.id} row={row} confirm={confirm} />)}</ul>
    </Section>
  );
}
