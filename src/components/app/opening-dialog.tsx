'use client';
import { PackageOpen } from 'lucide-react';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { useRouter } from '@/i18n/navigation';
import { useState } from 'react';
import type { ContentLine, OpeningSearchHit, OpeningView } from '@/app/_lib/opening-actions';
import { Button } from '@/components/ui/button';
import { DialogFooter, DialogHeading } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';
import { TriggerDialog } from './dialogs';
import { FormAlert } from './form-alert';
import { Field } from './form-field';
import { ContentEditor } from './opening-content-editor';
import { contentLines, lineError, openCount, todayForInput, tooManyLines, type NamedLine } from './opening-view-lines';
import { parseQuantity } from './quantity-stepper';
import { callAction, useScopedAction, type ScopedAction } from './scoped-action';

// Öffnen mit Einstand (Spec Öffnen §5, Plan O3): Dialog am Sealed-Posten und am geöffneten Posten, Inhalt wie beim
// Hinzufügen erfassen, Vorschau der Verteilung. Schreiben nur über die Server Actions.

export type OpeningScopedActions = {
  open: ScopedAction<[entryId: string, open: { quantity: number; date: string }, lines: ContentLine[]], { id: string }>;
  preview: ScopedAction<[entryId: string, lines: ContentLine[], open?: { quantity: number; date: string }], OpeningView>;
  addContent: ScopedAction<[openingId: string, lines: ContentLine[]], OpeningView>;
  reset: ScopedAction<[openingId: string, mode: 'remove' | 'detach'], { id: string }>;
  view: ScopedAction<[openingId: string], OpeningView>;
  names: ScopedAction<[ids: string[], locale: 'de' | 'en'], Record<string, string>>;
  search: ScopedAction<[gameId: string, query: string, locale: 'de' | 'en'], OpeningSearchHit[]>;
};

/** Betrag mit Währung in der Sprache der Seite. */
export function useMoney() {
  const format = useFormatter();
  return (minor: number, currency: string) => format.number(minor / 100, { style: 'currency', currency });
}

/** Verteilungsvorschau je Inhaltszeile (Nachbesserung PR #59): Menge, Stückpreis und Währung, von Hand markiert. */
function DistributionPreview({ view, names }: { view: OpeningView; names: Map<string, string> }) {
  const t = useTranslations('collection');
  const money = useMoney();
  const currency = view.opening.purchaseCurrency;
  return (
    <Notice as="div" role="status" tone="secondary" className="grid gap-1.5">
      <p className="font-normal">{view.contentCostMinor !== null ? t('previewCost', { amount: money(view.contentCostMinor, currency) }) : t('previewUnknown')}</p>
      {view.content.length > 0 && (
        <ul className="grid gap-0.5 text-note" aria-label={t('previewLines')}>
          {view.content.map(row => {
            const name = names.get(row.itemId ?? row.ownProductId ?? '') ?? '';
            return (
              <li key={row.id} className="flex justify-between gap-3 tabular-nums">
                <span className="min-w-0 wrap-anywhere">{name}</span>
                <span className="shrink-0">{row.purchaseMinor === null ? t('previewLineNone', { count: row.quantity })
                  : t(row.purchaseManual ? 'previewLineManual' : 'previewLine', { count: row.quantity, amount: money(row.purchaseMinor, row.purchaseCurrency) })}</span>
              </li>
            );
          })}
        </ul>
      )}
      {view.unassignedMinor > 0 && <p className="text-note">{t('previewUnassigned', { amount: money(view.unassignedMinor, currency) })}</p>}
      {view.manualExceeds && <p className="text-note">{t('previewExceeds')}</p>}
    </Notice>
  );
}

/**
 * Dialog „Öffnen“ am aktiven Sealed-Posten und „Inhalt ergänzen“ an einer Öffnung: Stückzahl (bei Menge > 1), Datum
 * (heute, änderbar), Inhalt mit Suche, Vorschau der Verteilung und Senden. „Später weiter erfassen“ öffnet ohne Inhalt;
 * bei `openingId` läuft der Dialog als „Inhalt ergänzen“ ohne Stückzahl und Datum. Beträge in der Kaufpreiswährung der Öffnung.
 */
export function OpeningDialog({ entryId, openingId, game, quantity, actions, language, currency, timezone, triggerLabel, variant = 'default', iconOnly = false, onDone }: {
  /** ID des aktiven Sealed-Postens („Öffnen“); mit `openingId` stattdessen „Inhalt ergänzen“. */
  entryId?: string; openingId?: string; /** Spiel des Postens: darin sucht der Inhalt. */
  game: string; /** Menge des Postens, höchste Wahl der Stückzahl (nur „Öffnen“). */
  quantity?: number; actions: OpeningScopedActions; language: string; /** Kaufpreiswährung der Öffnung. */ currency: string;
  timezone: string; iconOnly?: boolean; triggerLabel: string; variant?: 'default' | 'outline'; onDone?: () => void;
}) {
  const t = useTranslations('collection');
  const ta = useTranslations('add');
  const locale = useLocale() as 'de' | 'en';
  const router = useRouter();
  const open = useScopedAction(actions.open);
  const preview = useScopedAction(actions.preview);
  const addContent = useScopedAction(actions.addContent);
  const names = useScopedAction(actions.names);
  const [openState, setOpenState] = useState(false);
  const [count, setCount] = useState(1);
  const [date, setDate] = useState(todayForInput(timezone));
  const [lines, setLines] = useState<NamedLine[]>([]);
  const [view, setView] = useState<OpeningView | null>(null);
  const [known, setKnown] = useState<Map<string, string>>(new Map());
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const isAdd = !!openingId;
  const flat = (): ContentLine[] => contentLines(lines, currency);
  const lineNames = new Map([...known, ...lines.map(l => [l.itemId ?? l.ownProductId ?? '', l.name] as const)]);
  async function showPreview(next: OpeningView) {
    setView(next);
    // Namen schon vorhandenen Inhalts („Inhalt ergänzen“) holt die Seite nach; neue Zeilen tragen ihren Namen selbst.
    const missing = next.content.map(r => r.itemId ?? r.ownProductId ?? '').filter(id => id && !lineNames.has(id));
    if (missing.length) await callAction(() => names(missing, locale), data => setKnown(prev => new Map([...prev, ...Object.entries(data)])), () => {});
  }
  async function runPreview() {
    setFailure(null);
    if (isAdd) await callAction(() => preview(openingId!, flat()), showPreview, setFailure);
    else await callAction(() => preview(entryId!, flat(), { quantity: openCount(count, quantity), date }), showPreview, setFailure);
  }
  // Auch Stückzahl und Datum: nach einer Teilöffnung gilt die Restmenge (Codeprüfung 02.11.2026).
  function reset() { setLines([]); setView(null); setCount(1); setDate(todayForInput(timezone)); }
  async function submit(later: boolean) {
    setPending(true); setFailure(null);
    const send = later ? [] : flat();
    let done = false;
    if (isAdd) await callAction(() => addContent(openingId!, send), () => { done = true; }, setFailure);
    else await callAction(() => open(entryId!, { quantity: openCount(count, quantity), date }, send), () => { done = true; }, setFailure);
    setPending(false);
    if (!done) return;
    setOpenState(false); reset();
    onDone?.(); router.refresh();
  }
  const tooMany = tooManyLines(lines);
  const badLines = tooMany || lines.some(line => lineError(line) !== '');
  return (
    <TriggerDialog open={openState} onOpenChange={next => { setOpenState(next); if (!next) reset(); }} className="sm:max-w-lg"
      trigger={<Button type="button" variant={iconOnly ? 'quiet' : variant} size={iconOnly ? 'icon-sm' : 'default'} aria-label={iconOnly ? triggerLabel : undefined}>{iconOnly ? <PackageOpen aria-hidden /> : triggerLabel}</Button>}>
        <DialogHeading title={isAdd ? t('contentTitle') : t('openTitle')} body={isAdd ? t('contentBody') : t('openBody')} />
        <FormAlert code={tooMany ? 'OPENING_TOO_MANY_LINES' : failure} />
        {!isAdd && (
          <div className="grid gap-3">
            {quantity !== undefined && quantity > 1 && (
              <div className="grid gap-1.5">
                <span id="o-count-label" className="text-small font-normal">{t('openCount', { max: quantity })}</span>
                <div className="flex items-center gap-2">
                  <Button type="button" variant="quiet" size="icon" aria-label={ta('decrease')} aria-controls="o-count" disabled={count <= 1} onClick={() => setCount(c => Math.max(1, c - 1))}>−</Button>
                  <Input id="o-count" aria-labelledby="o-count-label" type="number" inputMode="numeric" min={1} max={quantity} value={count} className="w-16 text-center tabular-nums"
                    onChange={e => setCount(Math.min(quantity, parseQuantity(e.target.value)))} />
                  <Button type="button" variant="quiet" size="icon" aria-label={ta('increase')} aria-controls="o-count" onClick={() => setCount(c => Math.min(quantity, c + 1))}>+</Button>
                </div>
              </div>
            )}
            <Field id="o-date" label={t('openDate')}>
              <Input id="o-date" type="date" value={date} onChange={e => setDate(e.target.value)} className="w-44" />
            </Field>
          </div>
        )}
        <ContentEditor search={actions.search} game={game} language={language} currency={currency} lines={lines} setLines={next => { setLines(next); setView(null); }} />
        {view && <DistributionPreview view={view} names={lineNames} />}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={pending || badLines} onClick={() => void runPreview()}>{t('preview')}</Button>
          <Button type="button" disabled={pending || badLines} onClick={() => void submit(false)}>{isAdd ? t('contentSubmit') : t('openSubmit')}</Button>
          {!isAdd && <Button type="button" variant="outline" disabled={pending} onClick={() => void submit(true)}>{t('openLater')}</Button>}
        </DialogFooter>
    </TriggerDialog>
  );
}
