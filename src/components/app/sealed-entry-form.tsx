'use client';
import { EmptyNote } from './states';
import { Check, CheckCircle2, CircleDashed, Search, Sparkles } from 'lucide-react';
import { ItemImage } from './item-image';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { AddHit } from '@/app/_lib/add-actions';
import type { ActionResult } from '@/app/_lib/errors';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';
import type { Locale } from '@/i18n/routing';
import { cn } from '@/lib/utils';
import { MergeDialog, PurchaseFields, StickySubmit, takeEntryDraft, useEntrySave, useHoldDraft, useIsClient, type Purchase, type ScopedAddAction } from './entry-save';
import { DraftNotice, sealedDraftUse } from './draft-notice';
import { languageOptions, nameOptions, SEALED_CONDITIONS, useConditionOptions } from './entry-traits';
import { FormAlert } from './form-alert';
import { ChoiceGroup, Field, SelectField } from './form-field';
import { HitChoice } from './hit-picker';
import { useFormScope } from './form-scope';
import { keepPurchase, readLast, saveLast } from './last-values';
import { useScopedActions, type ScopedAction } from './scoped-action';
import { LoadingNote } from './states';

type Game = { id: string; name: string; languages: string[]; linkSource: string | null };
type Outcome = { kind: 'catalog' | 'unique' | 'open' | 'created'; name: string; similar?: boolean };
type SealedState = Purchase & { game: string; query: string; language: string; condition: string };
type SealedView = { hits: AddHit[] | null; chosen: AddHit | null; outcome: Outcome | null; ownName: string; ownCategory: string; ownLanguage: string; url: string };
export type SealedEntryActions = {
  search: ScopedAction<[gameId: string, query: string, locale: Locale], AddHit[]>;
  create: ScopedAction<[form: FormData], { hit: AddHit; similar: number }>;
  learn: ScopedAction<[url: string, locale: Locale], { outcome: 'catalog' | 'unique' | 'open'; hit: AddHit | null }>;
  add: ScopedAddAction;
};
const CATEGORIES = ['display', 'booster', 'etb_bundle', 'box_collection', 'tin', 'deck', 'blister', 'other'] as const;

/** Sealed über Suche (Spec §8.3); ohne Treffer „Produkt anlegen“ oder „Link einfügen“ (Spec §6), Ergebnis sichtbar. */
// `initialGame` belegt das Spiel vor (Spiel-Ansicht oder Suche, `?game=`); `initialQuery` sucht beim Öffnen gleich (Suche, `?q=`);
// `initialChosen` ist das im Katalog angeklickte Produkt (`?item=`, Nachtrag Katalog-Ansicht) und hat Vorrang vor einem Entwurf.
// `currencies`: Kontowährungen, die erste ist die Vorbelegung des Kaufpreises (Plan Preise T4.7a).
type Props = { games: Game[]; folders: { id: string; name: string }[]; currencies: string[]; actions: SealedEntryActions; initialGame?: string; initialQuery?: string; initialChosen?: AddHit };

export function SealedEntryForm(props: Props) {
  return useIsClient() ? <SealedEntryFields {...props} /> : <LoadingNote />;
}

function viewOf(draft: Partial<SealedState & SealedView>, initialChosen?: AddHit): SealedView {
  return {
    hits: Array.isArray(draft.hits) ? draft.hits : null, chosen: draft.chosen && typeof draft.chosen === 'object' ? draft.chosen : initialChosen ?? null,
    outcome: draft.outcome && typeof draft.outcome === 'object' ? draft.outcome : null,
    ownName: typeof draft.ownName === 'string' ? draft.ownName : '', ownCategory: typeof draft.ownCategory === 'string' ? draft.ownCategory : 'display',
    ownLanguage: typeof draft.ownLanguage === 'string' ? draft.ownLanguage : '', url: typeof draft.url === 'string' ? draft.url : '',
  };
}

function SealedEntryFields({ games, folders, currencies, actions: scopedActions, initialGame, initialQuery, initialChosen }: Props) {
  const actions = useScopedActions(scopedActions)!;
  const scope = useFormScope();
  const t = useTranslations('add');
  const conditions = useConditionOptions();
  const tcat = useTranslations('category');
  const locale = useLocale() as Locale;
  // Ein über Sprachwechsel oder Sitzungsablauf gehaltener Stand umfasst Merkmale, Treffer, Auswahl, Ergebnis und die
  // Felder „Produkt anlegen“ und „Link einfügen“ (Nachbesserung PR #38).
  // Ein gehaltener Entwurf behält Betrag und Währung nur zusammen und nur in einer Kontowährung (Gegenlesen PR #51).
  const [held] = useState(() => keepPurchase(takeEntryDraft<SealedState & SealedView>('add-sealed', scope), currencies));
  const [use] = useState(() => sealedDraftUse(held, initialChosen?.id));
  const [conflict, setConflict] = useState(use === 'offer');
  const draft = use === 'apply' ? held : {} as typeof held;
  const [state, setState] = useState<SealedState>(() => {
    const last = readLast(scope, 'sealed', { games: games.map(g => g.id), folders: folders.map(f => f.id), languages: games.flatMap(g => g.languages), conditions: SEALED_CONDITIONS, currencies });
    const start = games.find(g => g.id === initialGame) ?? games[0];
    const base: SealedState = { game: start?.id ?? '', query: '', language: start?.languages[0] ?? '', condition: 'sealed', quantity: 1, purchasePrice: '', purchaseCurrency: currencies[0] ?? 'EUR', purchaseDate: '', folderId: '' };
    const kept = Object.fromEntries(Object.entries(draft).filter(([k]) => k in base));
    // Vorbelegtes Spiel: die Sprache eines anderen zuletzt genutzten Spiels passt nicht dazu.
    const fromLast = initialGame && last.game !== undefined && last.game !== initialGame ? Object.fromEntries(Object.entries(last).filter(([k]) => k !== 'game' && k !== 'language')) : last;
    const initial = { ...base, ...fromLast, ...(initialQuery ? { query: initialQuery } : {}), quantity: last.quantity ? Number(last.quantity) : 1, ...kept };
    // Angeklicktes Produkt: Sprache nur, wenn das Produkt sie zulässt.
    return initialChosen && !draft.chosen && !initialChosen.languages.includes(initial.language) ? { ...initial, language: initialChosen.languages[0] ?? initial.language } : initial;
  });
  const [view, setView] = useState<SealedView>(() => viewOf(draft, initialChosen));
  const { hits, chosen, outcome } = view;
  const setView1 = (p: Partial<SealedView>) => setView(v => ({ ...v, ...p }));
  const setHits = (h: AddHit[] | null) => setView1({ hits: h });
  const setChosen = (c: AddHit | null) => setView1({ chosen: c });
  const setOutcome = (o: Outcome | null) => setView1({ outcome: o });
  const [saved, setSaved] = useState<{ name: string; quantity: number } | null>(null);
  const [sideFailure, setSideFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const queryRef = useRef<HTMLInputElement>(null);
  const game = games.find(g => g.id === state.game) ?? games[0];
  const ownLanguage = game?.languages.includes(view.ownLanguage) ? view.ownLanguage : game?.languages.includes(state.language) ? state.language : game?.languages[0] ?? '';
  const patch = (p: Partial<SealedState>) => { setState(s => ({ ...s, ...p })); setSaved(null); };
  const categoryName = (c: string | null) => (c && (CATEGORIES as readonly string[]).includes(c) ? tcat(c as 'other') : '');

  const holdDraft = useHoldDraft('add-sealed', { ...state, ...view });

  // Abgelaufene Sitzung wie beim Speichern: Stand halten, zur Anmeldung; sonst die Meldung zum Code.
  const sideFail = (result: { code: string; field?: string }) => (result.code === 'UNAUTHORIZED' ? fail(result) : setSideFailure(result.code));
  // Nur die jüngste Suche zählt; ein Spielwechsel entwertet laufende (Codeprüfung 02.11.2026): sonst überschrieb eine verspätete
  // Antwort neuere Treffer oder brachte Treffer des vorigen Spiels zurück.
  const searchTicket = useRef(0);
  async function search(event?: FormEvent) {
    event?.preventDefault();
    const query = state.query.trim(); setOutcome(null); setSideFailure(null);
    const ticket = ++searchTicket.current;
    if (!query) { setHits(null); return; }
    const result = await actions.search(state.game, query, locale);
    if (ticket !== searchTicket.current) return;
    if (result.ok) setView1({ hits: result.data, ...(result.data.length ? {} : { ownName: query }) }); else sideFail(result);
  }
  function choose(hit: AddHit) {
    setChosen(hit); setSaved(null);
    if (!hit.languages.includes(state.language)) setState(s => ({ ...s, language: hit.languages[0] ?? s.language }));
  }
  async function side<T>(call: () => Promise<ActionResult<T>>, then: (data: T) => void) {
    setBusy(true); setSideFailure(null);
    let result: ActionResult<T>;
    try { result = await call(); } catch { result = { ok: false, code: 'unknown' }; }
    setBusy(false);
    if (result.ok) then(result.data); else sideFail(result);
  }
  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(); form.set('gameId', state.game); form.set('name', view.ownName); form.set('category', view.ownCategory);
    form.set('language', ownLanguage);
    void side(() => actions.create(form), data => { choose(data.hit); setOutcome({ kind: 'created', name: data.hit.name, similar: data.similar > 0 }); });
  }
  function learn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const url = view.url;
    void side(() => actions.learn(url, locale), data => {
      if (data.hit) choose(data.hit);
      setOutcome({ kind: data.outcome, name: data.hit?.name ?? '' });
    });
  }

  const { pending, failure, fail, duplicate, save, merge, cancelMerge } = useEntrySave(actions.add, (quantity, name) => {
    saveLast(scope, 'sealed', { ...state, quantity: String(state.quantity) });
    setState(s => ({ ...s, ordered: false }));
    setSaved({ name, quantity });
    requestAnimationFrame(() => queryRef.current?.focus());
  }, holdDraft);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!chosen || pending) return;
    const form = new FormData();
    for (const [k, v] of Object.entries({ [chosen.own ? 'ownProductId' : 'itemId']: chosen.id, language: state.language, condition: state.condition,
      quantity: String(state.quantity), purchasePrice: state.purchasePrice, purchaseCurrency: state.purchaseCurrency, purchaseDate: state.purchaseDate, folderId: state.folderId })) form.set(k, v);
    if (state.ordered) form.set('ordered', 'true');
    void save(form, chosen.name);
  }

  const languages = chosen?.languages.length ? chosen.languages : game?.languages ?? [];
  const OutcomeIcon = outcome?.kind === 'catalog' ? Check : outcome?.kind === 'open' ? CircleDashed : Sparkles;
  const outcomeText = outcome && (outcome.kind === 'catalog' ? t('resultCatalog', { name: outcome.name }) : outcome.kind === 'unique' ? t('resultUnique', { name: outcome.name })
    : outcome.kind === 'created' ? t('resultCreated', { name: outcome.name }) : outcome.name ? t('resultOpenOwn', { name: outcome.name }) : t('resultOpen'));
  // Aus der Suche geöffnet: einmal gleich suchen, außer ein gehaltener Entwurf bringt schon Treffer mit.
  const searched = useRef(false);
  useEffect(() => {
    if (searched.current || !initialQuery || hits) return;
    searched.current = true;
    void search();
  });
  function switchToDraft() {
    const kept = Object.fromEntries(Object.entries(held).filter(([k]) => k in state)) as Partial<SealedState>;
    setState(s => ({ ...s, ...kept })); setView(viewOf(held)); setConflict(false); setSaved(null);
  }
  return (
    <>
    {conflict && <DraftNotice name={(held.chosen as AddHit | null)?.name ?? ''} onDiscard={() => setConflict(false)} onSwitch={switchToDraft} />}
    <div className="grid gap-5 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] md:gap-8">
      <div className="grid content-start gap-4">
        <form onSubmit={search} role="search" className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
          <SelectField id="s-game" label={t('game')} name="game" value={state.game} options={nameOptions(games)}
            onChange={e => { searchTicket.current++; patch({ game: e.target.value }); setView1({ hits: null, chosen: null, outcome: null, ownLanguage: '' }); }} />
          <Field id="s-query" label={t('search')} hint={t('searchHint')}>
            <div className="relative">
              <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input ref={queryRef} id="s-query" name="query" type="search" value={state.query} onChange={e => patch({ query: e.target.value })} placeholder={t('searchPlaceholder')}
                className="pl-9" autoComplete="off" enterKeyHint="search" aria-describedby="s-query-hint" />
            </div>
          </Field>
        </form>
        {hits && hits.length > 0 && (
          <div className="grid gap-2">
            <p className="text-note text-muted-foreground" aria-live="polite">{t('hits', { count: hits.length })}</p>
            <ul className="grid gap-2">
              {hits.map(h => (
                <li key={`${h.own}-${h.id}`}>
                  <HitChoice chosen={chosen?.id === h.id} own={h.own} title={h.name} onClick={() => choose(h)}
                    meta={[categoryName(h.category), h.set, h.languages.map(l => l.toUpperCase()).join(' ')].filter(Boolean).join(', ')}
                    leading={<ItemImage src={h.image} alt="" kind="sealed" category={h.category} />}
                    trailing={(
                      <span className={cn('grid size-6 shrink-0 place-items-center rounded-full border', chosen?.id === h.id ? 'border-primary bg-primary text-primary-foreground' : 'border-input')}>
                        {chosen?.id === h.id && <Check aria-hidden className="size-3.5" />}
                        <span className="sr-only">{chosen?.id === h.id ? t('chosen') : t('choose')}</span>
                      </span>
                    )} />
                </li>
              ))}
            </ul>
          </div>
        )}
        {hits && hits.length === 0 && !outcome && (
          <div className="grid gap-4 py-4">
            <div className="grid gap-1">
              <EmptyNote>{t('noHitsTitle', { query: state.query.trim() })}</EmptyNote>
              <p className="text-small text-muted-foreground">{t('noHitsBody')}</p>
            </div>
            <form onSubmit={create} className="grid gap-3">
              <Field id="own-name" label={t('productName')}><Input id="own-name" name="name" value={view.ownName} onChange={e => setView1({ ownName: e.target.value })} autoComplete="off" /></Field>
              <div className="grid grid-cols-2 gap-3">
                <SelectField id="own-category" label={t('category')} name="category" value={view.ownCategory} onChange={e => setView1({ ownCategory: e.target.value })} options={CATEGORIES.map(c => ({ value: c, label: tcat(c) }))} />
                <SelectField id="own-language" label={t('productLanguage')} name="language" value={ownLanguage} onChange={e => setView1({ ownLanguage: e.target.value })} options={languageOptions(game?.languages ?? [])} />
              </div>
              <Button type="submit" variant="secondary" disabled={busy}>{t('createProduct')}</Button>
            </form>
            {game?.linkSource && (
              <form onSubmit={learn} className="grid gap-2 border-t border-border/40 pt-4">
                <Field id="own-link" label={t('linkLabel', { source: game.linkSource })}>
                  <Input id="own-link" name="url" type="url" inputMode="url" value={view.url} onChange={e => setView1({ url: e.target.value })} placeholder={t('linkPlaceholder')} autoComplete="off" />
                </Field>
                <Button type="submit" variant="outline" disabled={busy}>{t('pasteLink')}</Button>
              </form>
            )}
          </div>
        )}
        <FormAlert code={sideFailure} />
        {outcome && outcomeText && (
          <div className="grid gap-2">
            <Notice role="status" icon={OutcomeIcon} tone={outcome.kind === 'catalog' ? 'secondary' : outcome.kind === 'open' ? 'dashed' : 'accent'}>{outcomeText}</Notice>
            {outcome.similar && <p className="text-small text-muted-foreground">{t('similarHint')}</p>}
          </div>
        )}
      </div>
      <form onSubmit={submit} className="grid content-start gap-4" noValidate>
        <p className="text-small font-normal" aria-live="polite">{chosen ? t('chosenProduct', { name: chosen.name }) : t('chooseFirst')}</p>
        <SelectField id="s-language" label={t('language')} className="max-w-[calc(50%-0.375rem)]" name="language" value={languages.includes(state.language) ? state.language : languages[0] ?? ''} disabled={!chosen} onChange={e => patch({ language: e.target.value })} options={languageOptions(languages)} />
        <ChoiceGroup name="s-condition" legend={t('condition')} value={state.condition} onChange={condition => patch({ condition })} options={conditions('sealed')} />
        <PurchaseFields prefix="sealed" value={state} onChange={patch} folders={folders} currencies={currencies} failure={failure} disabled={!chosen} />
        <FormAlert code={failure && !['quantity', 'purchasePrice', 'purchaseCurrency', 'purchaseDate', 'folderId'].includes(failure.field ?? '') ? failure.code : null} />
        {saved && <Notice role="status" icon={CheckCircle2}>{t('savedSealed', saved)}</Notice>}
        <StickySubmit disabled={!chosen || pending} label={t('submit')} />
      </form>
      <MergeDialog name={duplicate?.name ?? ''} existing={duplicate?.quantity ?? 0} adding={state.quantity} open={!!duplicate} pending={pending}
        onConfirm={() => { void merge(); }} onCancel={cancelMerge} />
    </div>
    </>
  );
}
