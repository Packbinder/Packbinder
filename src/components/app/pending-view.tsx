'use client';

import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { useState, type FormEvent, type ReactNode } from 'react';
import type { ActionResult } from '@/app/_lib/errors';
import type { OpeningSearchHit } from '@/app/_lib/opening-actions';
import type { PendingTarget } from '@/app/_lib/pending-actions';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DialogFooter, DialogHeading } from '@/components/ui/dialog';
import { Notice } from '@/components/ui/notice';
import { CheckInput } from '@/components/ui/radio';
import { useRouter } from '@/i18n/navigation';
import { TriggerDialog } from './dialogs';
import { languageOptions, useConditionOptions } from './entry-traits';
import { FormAlert } from './form-alert';
import { Field, SelectField } from './form-field';
import { HitChoice, HitSearchForm, HitTraitFields } from './hit-picker';
import { ownProductDefaults, pendingReasonKey, pendingSearchQuery, pendingTraits, type PendingTraits } from './pending-lines';
import { QuantityInput } from './quantity-stepper';
import { callAction, useScopedAction, type ScopedAction } from './scoped-action';
import { Money } from './value';

// Liste „Zu klären“ (Nachtrag Abgleich §2, K3): je offene Zeile Zuordnen, Sprache wählen, eigenes Produkt (Sealed) und Verwerfen; je
// zurückgehaltenes eigenes Produkt „Zur Prüfung geben“. Schreiben nur über die Actions der Schnittstelle; nach Erfolg lädt die Seite neu,
// die Zeile verschwindet, bei n = 0 auch der Eintrag im Bestand.

/** Eine offene Zeile, wie die Seite sie zeigt (übersetzt, ohne Konto-IDs außer der Zeile selbst). */
export type PendingView = {
  id: string; name: string; kind: 'card' | 'sealed'; gameId: string | null; game: string; set: string | null; number: string | null;
  variant: string | null; variantLabel: string | null; /** Druck aus einer fremden Datei ohne Abbildung (Spec Fremd-Import §2). */ variantHint: string | null; language: string | null; condition: string | null; quantity: number;
  purchaseMinor: number | null; purchaseCurrency: string; purchaseDate: string | null; note: string; status: 'active' | 'opened' | 'sold' | 'ordered'; statusAt: string | null; reason: string;
  fromOpening: boolean; category: string | null; grade: string | null; languages: string[]; chooseLanguage: boolean;
  /** Objekt, das der Import schon gefunden hat; der Dialog kommt damit vorbelegt. */ found: OpeningSearchHit | null;
};
export type HeldView = { id: string; name: string; game: string; category: string | null };
type Choice = { entryId: string | null; merged: boolean };
export type PendingScopedActions = {
  assign: ScopedAction<[id: string, choice: PendingTarget], Choice>;
  chooseLanguage: ScopedAction<[id: string, language: string], Choice>;
  asOwn: ScopedAction<[id: string, input?: { name?: string; category?: string; language?: string; condition?: string; quantity?: number }], { entryId: string | null; ownProductId: string }>;
  discard: ScopedAction<[id: string], object>;
  search: ScopedAction<[gameId: string, query: string, locale: 'de' | 'en'], OpeningSearchHit[]>;
};

/** Dialog mit einer bestätigenden Aktion; `run` liefert true bei Erfolg, dann schließt er und die Seite lädt neu. */
function PendingConfirm({ trigger, title, body, submit, destructive, children, run }: {
  trigger: ReactNode; title: string; body: string; submit: ReactNode; destructive?: boolean; children?: ReactNode;
  run: (fail: (code: string) => void) => Promise<boolean>;
}) {
  const tc = useTranslations('common');
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  async function confirm() {
    setPending(true); setFailure(null);
    const done = await run(setFailure);
    setPending(false);
    if (done) { setOpen(false); router.refresh(); }
  }
  return (
    <TriggerDialog open={open} onOpenChange={next => { setOpen(next); if (!next) setFailure(null); }} trigger={trigger}>
      <DialogHeading title={title} body={body} />
      {children}
      <FormAlert code={failure} />
      <DialogFooter>
        <Button type="button" variant="ghost" disabled={pending} onClick={() => setOpen(false)}>{tc('cancel')}</Button>
        <Button type="button" variant={destructive ? 'destructive' : 'default'} disabled={pending} onClick={() => void confirm()}>{submit}</Button>
      </DialogFooter>
    </TriggerDialog>
  );
}

/**
 * Angaben einer Zeile in einer Zeile Text: Spiel, Set und Nummer, Variante, Sprache, Zustand, Menge und mit `withPrice` der Kaufpreis
 * (Hinweis im Dialog). An der Zeile selbst stehen Kaufdatum und Kaufpreis eigens (Spec Bestellungen §3).
 */
function useDetails() {
  const t = useTranslations('pending');
  const tc = useTranslations('condition');
  const format = useFormatter();
  return (row: PendingView, withPrice = false) => [
    row.game, row.category, [row.set, row.number].filter(Boolean).join(' '), row.variantLabel, row.variantHint && t('variantHint', { print: row.variantHint }), row.language?.toUpperCase(),
    row.condition && tc.has(row.condition as 'NM') ? tc(row.condition as 'NM') : null, row.grade, t('pieces', { count: row.quantity }),
    withPrice && row.purchaseMinor !== null ? format.number(row.purchaseMinor / 100, { style: 'currency', currency: row.purchaseCurrency }) : null,
  ].filter(Boolean).join(', ');
}

/** „Zuordnen“: mit dem schon gefundenen Objekt vorbelegt, sonst Suche (vorbelegt mit dem Namen) und Treffer wählen; Variante, Sprache, Zustand und Menge prüfen, zuordnen. */
function AssignDialog({ row, actions }: { row: PendingView; actions: PendingScopedActions }) {
  const t = useTranslations('pending');
  const ta = useTranslations('add');
  const tc = useTranslations('common');
  const locale = useLocale() as 'de' | 'en';
  const router = useRouter();
  const details = useDetails();
  const search = useScopedAction(actions.search);
  const assign = useScopedAction(actions.assign);
  const [open, setOpen] = useState(false);
  // „Noch unterwegs“ wie beim Eintragen (Spec Bestellt §2): nur bei Zeilen ohne Öffnung und Verkauf; eine bestellte Zeile ist vorbelegt, eine Bestellzeile nicht.
  const canOrder = (row.status === 'active' || row.status === 'ordered') && !row.fromOpening;
  const [ordered, setOrdered] = useState(row.status === 'ordered');
  const [query, setQuery] = useState(pendingSearchQuery(row));
  const [hits, setHits] = useState<OpeningSearchHit[] | null>(null);
  const [chosen, setChosen] = useState<OpeningSearchHit | null>(row.found);
  const [traits, setTraits] = useState<PendingTraits | null>(row.found && pendingTraits(row, row.found));
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const field = (name: string) => `p-${row.id}-${name}`;
  async function runSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const q = query.trim(); if (!q || !row.gameId) return;
    setFailure(null); setChosen(null); setTraits(null);
    await callAction(() => search(row.gameId!, q, locale), data => setHits(data.filter(h => h.kind === row.kind)), setFailure);
  }
  function choose(hit: OpeningSearchHit) { setChosen(hit); setTraits(pendingTraits(row, hit)); }
  async function submit() {
    if (!chosen || !traits) return;
    setPending(true); setFailure(null);
    let done = false;
    await callAction(() => assign(row.id, { ...(chosen.own ? { ownProductId: chosen.id } : { itemId: chosen.id }), language: traits.language,
      variant: traits.variant, condition: traits.condition, quantity: traits.quantity, ...(canOrder && { ordered }) }), () => { done = true; }, setFailure);
    setPending(false);
    if (done) { setOpen(false); router.refresh(); }
  }
  return (
    <TriggerDialog open={open} onOpenChange={next => { setOpen(next); if (!next) { setHits(null); setChosen(row.found); setTraits(row.found && pendingTraits(row, row.found)); setFailure(null); } }} className="sm:max-w-lg"
      trigger={<Button variant="outline" type="button" size="sm">{t('assign')}</Button>}>
      <DialogHeading title={t('assignTitle', { name: row.name })} body={t('assignBody')} />
      <Notice tone="secondary" className="py-2">{t('assignHint', { details: details(row, true) })}</Notice>
      <HitSearchForm id={field('query')} onSubmit={runSearch} submit={t('searchSubmit')} input={{ value: query, onChange: e => setQuery(e.target.value) }} />
      {hits && hits.length > 0 && (
        <ul className="grid gap-2" aria-label={ta('hits', { count: hits.length })}>
          {hits.map(h => (
            <li key={`${h.kind}:${h.id}`}>
              <HitChoice chosen={chosen?.id === h.id} own={h.own} title={h.name} onClick={() => choose(h)}
                meta={[h.kind === 'sealed' ? h.category : null, [h.set, h.number].filter(Boolean).join(' '), h.languages.map(l => l.toUpperCase()).join(' ')].filter(Boolean).join(', ')} />
            </li>
          ))}
        </ul>
      )}
      {hits && hits.length === 0 && <p className="text-small text-muted-foreground">{ta('noHitsBody')}</p>}
      {chosen && traits && (
        <Card variant="outlined" className="grid gap-3 p-5">
          <p className="text-small font-normal">{ta('chosenProduct', { name: chosen.name })}</p>
          <div className="grid grid-cols-2 gap-3">
            <HitTraitFields hit={chosen} traits={traits} onChange={setTraits} idOf={field} />
            <Field id={field('quantity')} label={ta('quantity')}>
              <QuantityInput id={field('quantity')} value={traits.quantity} onChange={quantity => setTraits({ ...traits, quantity })} />
            </Field>
          </div>
          {canOrder && (
            <label className="flex items-start gap-2 text-small">
              <CheckInput checked={ordered} onChange={e => setOrdered(e.target.checked)} className="mt-0.5" />
              <span className="grid gap-0.5"><span className="font-normal">{ta('ordered')}</span><span className="text-note text-muted-foreground">{ta('orderedHint')}</span></span>
            </label>
          )}
        </Card>
      )}
      <FormAlert code={failure} />
      <DialogFooter>
        <Button type="button" variant="ghost" disabled={pending} onClick={() => setOpen(false)}>{tc('cancel')}</Button>
        <Button type="button" disabled={pending || !chosen || (chosen.kind === 'card' && !traits?.variant)} onClick={() => void submit()}>{t('assignSubmit')}</Button>
      </DialogFooter>
    </TriggerDialog>
  );
}

/** Eine offene Zeile mit Grund, Angaben und Aktionen. */
function PendingRow({ row, actions }: { row: PendingView; actions: PendingScopedActions }) {
  const t = useTranslations('pending');
  const format = useFormatter();
  const details = useDetails();
  const chooseLanguage = useScopedAction(actions.chooseLanguage);
  const asOwn = useScopedAction(actions.asOwn);
  const discard = useScopedAction(actions.discard);
  const ta = useTranslations('add');
  const conditions = useConditionOptions();
  const [language, setLanguage] = useState(row.languages.find(l => l.startsWith('zh')) ?? row.languages[0] ?? '');
  // Fehlende Angaben der Zeile (Sprache, Zustand, Menge) sind im Dialog wählbar (Gegenlesen PR #61, Befund 3).
  const [own, setOwn] = useState(() => ownProductDefaults(row));
  const date = (day: string) => format.dateTime(new Date(`${day}T00:00:00Z`), { dateStyle: 'medium', timeZone: 'UTC' });
  const status = row.status === 'sold' ? (row.statusAt ? t('statusSold', { date: date(row.statusAt) }) : t('statusSoldUndated'))
    : row.status === 'opened' ? (row.statusAt ? t('statusOpened', { date: date(row.statusAt) }) : t('statusOpenedUndated'))
      : row.status === 'ordered' ? (row.statusAt ? t('statusOrdered', { date: date(row.statusAt) }) : t('statusOrderedUndated')) : null;
  const run = <T,>(send: () => Promise<ActionResult<T>>) => async (fail: (code: string) => void) => { let done = false; await callAction(send, () => { done = true; }, fail); return done; };
  const labelId = `p-${row.id}-name`;
  return (
    <Card variant="row" as="li" aria-labelledby={labelId} className="grid gap-2 py-4">
      <div className="grid gap-1">
        <p id={labelId} className="font-semibold break-words">{row.name}</p>
        <p className="text-small text-muted-foreground">{details(row)}</p>
        {(row.purchaseDate || row.purchaseMinor !== null) && (
          <p className="flex flex-wrap gap-x-3 text-small text-muted-foreground">
            {row.purchaseDate && <span>{t('purchasedOn', { date: date(row.purchaseDate) })}</span>}
            {row.purchaseMinor !== null && <span>{t.rich('purchasePrice', { price: () => <Money minor={row.purchaseMinor!} currency={row.purchaseCurrency} sensitive /> })}</span>}
          </p>
        )}
        {row.note && <p className="text-small break-words">{row.note}</p>}
        <div className="flex flex-wrap gap-1.5">
          <Badge variant="outline">{t(`reason.${pendingReasonKey(row.reason)}` as 'reason.other')}</Badge>
          {status && <Badge variant="secondary">{status}</Badge>}
          {row.fromOpening && <Badge variant="secondary">{t('fromOpening')}</Badge>}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {row.gameId && <AssignDialog row={row} actions={actions} />}
        {row.chooseLanguage && (
          <PendingConfirm trigger={<Button type="button" size="sm" variant="outline">{t('chooseLanguage')}</Button>}
            title={t('chooseLanguageTitle', { name: row.name })} body={t('chooseLanguageBody')} submit={t('chooseLanguageSubmit')}
            run={run(() => chooseLanguage(row.id, language))}>
            <SelectField id={`p-${row.id}-choose`} label={t('chooseLanguage')} value={language} onChange={e => setLanguage(e.target.value)} options={languageOptions(row.languages)} />
          </PendingConfirm>
        )}
        {row.kind === 'sealed' && row.gameId && (
          <PendingConfirm trigger={<Button type="button" size="sm" variant="outline">{t('asOwn')}</Button>}
            title={t('asOwnTitle', { name: row.name })} body={t('asOwnBody')} submit={t('asOwnSubmit')} run={run(() => asOwn(row.id, own))}>
            <div className="grid grid-cols-2 gap-3">
              <SelectField id={`p-${row.id}-own-language`} label={ta('language')} value={own.language} onChange={e => setOwn({ ...own, language: e.target.value })} options={languageOptions(row.languages)} />
              <SelectField id={`p-${row.id}-own-condition`} label={ta('condition')} value={own.condition} onChange={e => setOwn({ ...own, condition: e.target.value })} options={conditions('sealed')} />
              <Field id={`p-${row.id}-own-quantity`} label={ta('quantity')}>
                <QuantityInput id={`p-${row.id}-own-quantity`} value={own.quantity} onChange={quantity => setOwn({ ...own, quantity })} />
              </Field>
            </div>
          </PendingConfirm>
        )}
        <PendingConfirm trigger={<Button type="button" size="sm" variant="ghost">{t('discard')}</Button>}
          title={t('discardTitle', { name: row.name })} body={t('discardBody')} submit={t('discardSubmit')} destructive run={run(() => discard(row.id))} />
      </div>
    </Card>
  );
}

export function PendingList({ rows, actions }: { rows: PendingView[]; actions: PendingScopedActions }) {
  return <ul className="grid gap-3">{rows.map(row => <PendingRow key={row.id} row={row} actions={actions} />)}</ul>;
}

/** Zurückgehaltene eigene Produkte (abgeleitet, keine Kopie): „Zur Prüfung geben“ mit Rückfrage. */
export function HeldProductList({ products, release }: { products: HeldView[]; release: ScopedAction<[id: string], object> }) {
  const t = useTranslations('collection');
  const send = useScopedAction(release);
  return (
    <ul className="grid gap-3">
      {products.map(p => (
        <Card variant="row" as="li" key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
          <span className="grid min-w-0 gap-0.5">
            <span className="font-semibold break-words">{p.name}</span>
            <span className="text-small text-muted-foreground">{[p.game, p.category].filter(Boolean).join(', ')}</span>
          </span>
          <PendingConfirm trigger={<Button type="button" size="sm" variant="outline">{t('releaseConfirm')}</Button>}
            title={t('releaseTitle', { name: p.name })} body={t('releaseBody')} submit={t('releaseConfirm')}
            run={async fail => { let done = false; await callAction(() => send(p.id), () => { done = true; }, fail); return done; }} />
        </Card>
      ))}
    </ul>
  );
}
