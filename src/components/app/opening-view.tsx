'use client';
import { useTranslations } from 'next-intl';
import { useRouter } from '@/i18n/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { OpeningView } from '@/app/_lib/opening-actions';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DialogFooter, DialogHeading } from '@/components/ui/dialog';
import { gradeBadge } from '@/core/collection/grading';
import { TriggerDialog } from './dialogs';
import { FormAlert } from './form-alert';
import { OpeningDialog, type OpeningScopedActions } from './opening-dialog';
import { Money } from './value';
import { ListSkeleton } from './states';
import { callAction, useScopedAction, type ScopedAction } from './scoped-action';

/**
 * Inhaltsliste am geöffneten Posten (Spec Öffnen §5): Summe des Einstands, je Zeile Name, Menge und Merkmale, Preis von Hand
 * markiert. Lädt Stand und Namen per Action, bietet „Inhalt ergänzen“ und „Zurücksetzen“ mit Rückfrage.
 */
export function OpeningPanel({ openingId, gameId, actions, language, locale, timezone }: {
  openingId: string; gameId: string; actions: OpeningScopedActions; language: string; locale: string; timezone: string;
}) {
  const t = useTranslations('collection');
  const tc = useTranslations('condition');
  const view = useScopedAction(actions.view);
  const names = useScopedAction(actions.names);
  const [state, setState] = useState<OpeningView | null | 'fail'>(null);
  const [nameMap, setNameMap] = useState<Map<string, string>>(new Map());
  const load = useCallback(() => { void callAction(() => view(openingId), setState, () => setState('fail')); }, [openingId, view]);
  // Liste am Handy und Tabelle hängen das Panel beide ein; laden nur das sichtbare, ein verstecktes erst, wenn es sichtbar wird
  // (Codeprüfung 02.11.2026: sonst doppelte Abfragen je Posten).
  const root = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (shown) return;
    const check = () => { if (root.current?.offsetParent) setShown(true); };
    check(); window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, [shown]);
  useEffect(() => { if (shown) load(); }, [shown, load]);
  useEffect(() => {
    if (!state || state === 'fail') return;
    const ids = state.content.map(row => row.itemId ?? row.ownProductId ?? '').filter(Boolean);
    if (!ids.length) return;
    void callAction(() => names(ids, locale as 'de' | 'en'), data => setNameMap(new Map(Object.entries(data))), () => {});
  }, [state, names, locale]);
  if (state === 'fail') return <p className="text-small text-muted-foreground">{t('openedNoContent')}</p>;
  if (!state) return <div ref={root}><ListSkeleton rows={2} /></div>;
  const cost = state.contentCostMinor; const currency = state.opening.purchaseCurrency;
  return (
    <div ref={root} className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-small font-normal">{t('openedContentTitle')}</p>
        <p className="text-small text-muted-foreground tabular-nums">{t.rich('openedContentCount', { count: state.content.reduce((sum, r) => sum + r.quantity, 0), amount: () => (cost === null ? '—' : <Money minor={cost} currency={currency} sensitive />) })}</p>
      </div>
      {state.content.length === 0 ? <p className="text-small text-muted-foreground">{t('openedNoContent')}</p> : (
        <ul className="grid gap-1.5">
          {state.content.map(row => (
            <Card as="li" variant="row" key={row.id} className="flex items-center justify-between gap-2 px-3 py-2 text-small">
              <span className="grid min-w-0 gap-0.5">
                <span className="font-normal wrap-anywhere">{nameMap.get(row.itemId ?? row.ownProductId ?? '') ?? row.itemId ?? row.ownProductId}</span>
                <span className="text-note text-muted-foreground">{row.quantity} ×, {row.language.toUpperCase()}, {tc(row.condition as 'NM')}{row.gradeCompany && row.gradeLabel && `, ${gradeBadge(row.gradeCompany, row.gradeLabel)}`}</span>
              </span>
              <span className="shrink-0 text-note text-muted-foreground tabular-nums">
                {row.purchaseManual && row.purchaseMinor !== null && <>{t('contentPrice')}: <Money minor={row.purchaseMinor} currency={row.purchaseCurrency} sensitive /></>}
              </span>
            </Card>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <OpeningDialog openingId={openingId} game={gameId} actions={actions} language={language} currency={currency} timezone={timezone} triggerLabel={t('contentTitle')} variant="outline" onDone={load} />
        <OpeningReset openingId={openingId} reset={actions.reset} triggerLabel={t('resetLabel')} onDone={load} />
      </div>
    </div>
  );
}

/**
 * „Zurücksetzen“ an einer Öffnung mit Rückfrage: Inhalt entfernen (Posten weg) oder nur lösen (Posten bleiben,
 * openedFrom fliegt). Erfolg meldet `onDone`, die Seite lädt neu.
 */
export function OpeningReset({ openingId, reset, triggerLabel, onDone }: {
  openingId: string; reset: ScopedAction<[openingId: string, mode: 'remove' | 'detach'], { id: string }>;
  triggerLabel: string; onDone?: () => void;
}) {
  const t = useTranslations('collection');
  const tc = useTranslations('common');
  const router = useRouter();
  const run = useScopedAction(reset);
  const [openState, setOpenState] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  async function submit(mode: 'remove' | 'detach') {
    setPending(true); setFailure(null);
    let done = false;
    await callAction(() => run(openingId, mode), () => { done = true; }, setFailure);
    setPending(false);
    if (!done) return;
    setOpenState(false); onDone?.(); router.refresh();
  }
  return (
    <TriggerDialog open={openState} onOpenChange={setOpenState} trigger={<Button type="button" variant="outline">{triggerLabel}</Button>}>
        <DialogHeading title={t('resetTitle')} body={t('resetBody')} />
        <FormAlert code={failure} />
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={pending} onClick={() => setOpenState(false)}>{tc('cancel')}</Button>
          <Button type="button" variant="outline" disabled={pending} onClick={() => void submit('detach')}>{t('resetKeep')}</Button>
          <Button type="button" variant="destructive" disabled={pending} onClick={() => void submit('remove')}>{t('resetRemove')}</Button>
        </DialogFooter>
    </TriggerDialog>
  );
}
