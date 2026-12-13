'use client';
import { CheckCircle2 } from 'lucide-react';
import { ItemImage } from './item-image';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { CardPreview } from '@/app/_lib/add-actions';
import type { ActionResult } from '@/app/_lib/errors';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';
import type { Locale } from '@/i18n/routing';
import { MergeDialog, PurchaseFields, StickySubmit, takeEntryDraft, useEntrySave, useHoldDraft, useIsClient, type Purchase, type ScopedAddAction } from './entry-save';
import { DraftNotice, cardDraftUse } from './draft-notice';
import { CARD_CONDITIONS, languageOptions, nameOptions, useConditionOptions } from './entry-traits';
import { FormAlert, useErrorText } from './form-alert';
import { ChoiceGroup, Field, SelectField } from './form-field';
import { GradeFields } from './grade-fields';
import { useFormScope } from './form-scope';
import { keepPurchase, readLast, saveLast } from './last-values';
import { useScopedActions, type ScopedAction } from './scoped-action';
import { LoadingNote } from './states';

type Option = { id: string; name: string };
type CardState = Purchase & { game: string; set: string; number: string; variant: string; language: string; condition: string; gradeCompany: string; gradeLabel: string; gradeCert: string };
const NOT_GRADED = { gradeCompany: '', gradeLabel: '', gradeCert: '' };
export type CardEntryActions = {
  lookup: ScopedAction<[gameId: string, setCode: string, number: string, locale: Locale], CardPreview | null>;
  sets: ScopedAction<[gameId: string, locale: Locale], { code: string; name: string }[]>;
  add: ScopedAddAction;
};

/**
 * Karte über Set und Nummer (Spec §8.3, Plan M5 B3): Vorschau, dann Merkmale, vorbelegt mit den letzten Werten. Enter
 * speichert, das Formular bleibt offen und der Fokus springt auf die Nummer.
 */
// `initialGame` belegt das Spiel vor (Spiel-Ansicht oder Suche, `?game=`), `initialCard` Set und Nummer (Katalog `?item=` oder
// Katalogtreffer der Suche, `?set=&number=`); `initialSets` gehören zum vorbelegten bzw. ersten Spiel. Die angeklickte Karte hat
// Vorrang: Ein gehaltener Entwurf für eine andere Karte wird nur angeboten (Nachtrag Katalog-Ansicht).
// `currencies`: Kontowährungen, die erste ist die Vorbelegung des Kaufpreises (Plan Preise T4.7a).
type Props = { games: Option[]; languages: Record<string, string[]>; initialSets: { code: string; name: string }[]; folders: Option[]; currencies: string[]; actions: CardEntryActions; initialGame?: string; initialCard?: { set: string; number: string } };

export function CardEntryForm(props: Props) {
  return useIsClient() ? <CardEntryFields {...props} /> : <LoadingNote />;
}

function CardEntryFields({ games, languages, initialSets, folders, currencies, actions: scopedActions, initialGame, initialCard }: Props) {
  const first = initialGame ?? games[0]?.id ?? '';
  const actions = useScopedActions(scopedActions)!;
  const scope = useFormScope();
  const t = useTranslations('add');
  const conditions = useConditionOptions();
  const errorText = useErrorText();
  const locale = useLocale() as Locale;
  const numberRef = useRef<HTMLInputElement>(null);
  // Ein gehaltener Entwurf behält Betrag und Währung nur zusammen und nur in einer Kontowährung (Gegenlesen PR #51).
  const [held] = useState(() => keepPurchase(takeEntryDraft<CardState>('add-card', scope), currencies));
  const [use] = useState(() => cardDraftUse(held, initialCard && { game: first, ...initialCard }));
  const [conflict, setConflict] = useState(use === 'offer');
  const [state, setState] = useState<CardState>(() => {
    const last = readLast(scope, 'card', { games: games.map(g => g.id), folders: folders.map(f => f.id), languages: Object.values(languages).flat(), conditions: CARD_CONDITIONS, currencies });
    const base: CardState = { game: first, set: '', number: '', variant: '', language: languages[first]?.[0] ?? '', condition: 'NM',
      quantity: 1, purchasePrice: '', purchaseCurrency: currencies[0] ?? 'EUR', purchaseDate: '', folderId: '', ...NOT_GRADED };
    // Vorbelegtes Spiel: Set, Variante und Sprache eines anderen zuletzt genutzten Spiels passen nicht dazu.
    const fromLast = initialGame && last.game !== undefined && last.game !== initialGame ? { ...last, game: initialGame, set: undefined, variant: undefined, language: undefined } : last;
    const kept = Object.fromEntries(Object.entries(fromLast).filter(([, v]) => v !== undefined));
    return { ...base, ...kept, ...(initialCard ? { set: initialCard.set, number: initialCard.number, variant: '' } : {}), quantity: last.quantity ? Number(last.quantity) : 1, ...(use === 'apply' ? held : {}) };
  });
  const [sets, setSets] = useState(initialSets);
  const [preview, setPreview] = useState<{ key: string; card: CardPreview | null } | null>(null);
  const [saved, setSaved] = useState<{ name: string; quantity: number } | null>(null);
  const patch = (p: Partial<CardState>) => { setState(s => ({ ...s, ...p })); setSaved(null); };
  const key = `${state.game}\u0000${state.set.trim()}\u0000${state.number.trim()}`;
  const card = preview?.key === key ? preview.card : null;
  const missing = preview?.key === key && preview.card === null && state.number.trim() !== '';

  const holdDraft = useHoldDraft('add-card', state);

  // Sets folgen dem Spiel; die des ersten Spiels liefert die Seite mit.
  const [setsFor, setSetsFor] = useState(first);
  useEffect(() => {
    if (state.game === setsFor) return;
    let live = true;
    void actions.sets(state.game, locale).then(r => { if (live && r.ok) { setSets(r.data); setSetsFor(state.game); } });
    return () => { live = false; };
  }, [actions, state.game, setsFor, locale]);

  // Nur Antworten werden gemerkt; ein Fehler (etwa abgelaufene Sitzung) ist kein „nicht gefunden“.
  async function lookup(): Promise<ActionResult<CardPreview | null>> {
    if (!state.set.trim() || !state.number.trim()) return { ok: true, data: null };
    if (preview?.key === key) return { ok: true, data: preview.card };
    const result = await actions.lookup(state.game, state.set.trim(), state.number.trim(), locale);
    if (result.ok) setPreview({ key, card: result.data });
    return result;
  }
  useEffect(() => {
    if (!state.set.trim() || !state.number.trim() || preview?.key === key) return;
    const timer = setTimeout(() => { void lookup(); }, 250);
    return () => clearTimeout(timer);
  });

  const focusNumber = () => requestAnimationFrame(() => { numberRef.current?.focus(); numberRef.current?.select(); });
  const { pending, failure, fail, duplicate, save, merge, cancelMerge } = useEntrySave(actions.add, (quantity, name) => {
    saveLast(scope, 'card', { ...state, quantity: String(state.quantity) });
    // Das Grading gilt nur für diese Karte (Spec Grading §3): nicht gemerkt, damit nicht jede nächste als PSA 10 eingetragen wird.
    setState(s => ({ ...s, ordered: false, ...NOT_GRADED }));
    setSaved({ name, quantity });
    focusNumber();
  }, holdDraft);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const result = await lookup();
    if (!result.ok) { fail(result); return; }
    const found = result.data;
    if (!found) { setPreview({ key, card: null }); focusNumber(); return; }
    const variant = found.variants.some(v => v.id === state.variant) ? state.variant : found.variants[0]?.id ?? '';
    const language = found.languages.includes(state.language) ? state.language : found.languages[0] ?? '';
    if (variant !== state.variant || language !== state.language) setState(s => ({ ...s, variant, language }));
    const form = new FormData();
    for (const [k, v] of Object.entries({ itemId: found.itemId, variant, language, condition: state.condition, quantity: String(state.quantity),
      purchasePrice: state.purchasePrice, purchaseCurrency: state.purchaseCurrency, purchaseDate: state.purchaseDate, folderId: state.folderId })) form.set(k, v);
    if (state.ordered) form.set('ordered', 'true');
    if (state.gradeCompany || state.gradeLabel || state.gradeCert) { form.set('gradeCompany', state.gradeCompany); form.set('gradeLabel', state.gradeLabel); form.set('gradeCert', state.gradeCert); }
    await save(form, found.name);
  }

  const gameLanguages = card?.languages ?? languages[state.game] ?? [];
  const fieldError = failure?.field ? errorText(failure.code) : undefined;
  return (
    <>
    {conflict && <DraftNotice name={[held.set, held.number].filter(Boolean).join(' ')} onDiscard={() => setConflict(false)}
      onSwitch={() => { setState(s => ({ ...s, ...held })); setConflict(false); setSaved(null); }} />}
    <form onSubmit={onSubmit} className="grid gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] md:gap-8" noValidate>
      <div className="grid content-start gap-4">
        <SelectField id="game" label={t('game')} name="game" value={state.game} onChange={e => patch({ game: e.target.value, set: '', number: '' })} options={nameOptions(games)} />
        <div className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] gap-3">
          <Field id="set" label={t('set')} hint={sets.length ? undefined : t('noSets')}>
            <Input id="set" name="set" list="set-options" value={state.set} onChange={e => patch({ set: e.target.value })} placeholder={t('setPlaceholder')} autoComplete="off" autoCapitalize="none" />
            <datalist id="set-options">{sets.map(s => <option key={s.code} value={s.code}>{s.name}</option>)}</datalist>
          </Field>
          <Field id="number" label={t('number')} error={missing ? t('notFound', { set: state.set.trim(), number: state.number.trim() }) : undefined}>
            <Input ref={numberRef} id="number" name="number" value={state.number} onChange={e => patch({ number: e.target.value })}
              placeholder={t('numberPlaceholder')} inputMode="text" autoCapitalize="characters" autoComplete="off" enterKeyHint="done"
              aria-invalid={missing || undefined} aria-describedby={missing ? 'number-error' : undefined} className="text-section font-semibold tabular-nums" />
          </Field>
        </div>
        <Card as="section" variant="outlined" aria-live="polite" aria-labelledby="preview-title" className="grid gap-1 p-5">
          <h2 id="preview-title" className="text-note font-normal text-muted-foreground">{t('preview')}</h2>
          {card ? (
            <div className="flex items-center gap-4">
              <ItemImage src={card.image} alt={`${card.name}, ${card.setName} ${card.number}`} kind="card" size="large" className="w-36 shrink-0" />
              <div className="grid min-w-0 gap-0.5">
                <p className="text-section font-semibold leading-tight">{card.name}</p>
                <p className="text-small text-muted-foreground">{card.setName} {card.number}</p>
                {card.rarity && <p className="text-small text-muted-foreground">{t('rarity')}: {card.rarity}</p>}
              </div>
            </div>
          ) : <p className="text-small text-muted-foreground">{t('previewEmpty')}</p>}
        </Card>
      </div>
      <div className="grid content-start gap-4">
        {card && card.variants.length > 0 && (
          <ChoiceGroup name="variant" legend={t('variant')} value={card.variants.some(v => v.id === state.variant) ? state.variant : card.variants[0].id}
            onChange={variant => patch({ variant })} options={card.variants.map(v => ({ value: v.id, label: v.label }))} />
        )}
        <div className="grid grid-cols-2 gap-3">
          <SelectField id="language" label={t('language')} error={failure?.field === 'language' ? fieldError : undefined} name="language" value={gameLanguages.includes(state.language) ? state.language : gameLanguages[0] ?? ''} onChange={e => patch({ language: e.target.value })} options={languageOptions(gameLanguages)} />
          <SelectField id="condition" label={t('condition')} name="condition" value={state.condition} onChange={e => patch({ condition: e.target.value })} options={conditions('card')} />
        </div>
        <PurchaseFields prefix="card" value={state} onChange={patch} folders={folders} currencies={currencies} failure={failure} />
        <GradeFields idOf={field => `card-${field}`} values={state} onChange={patch} errorOf={field => (failure?.field === field ? fieldError : undefined)} />
        <FormAlert code={failure && !['quantity', 'purchasePrice', 'purchaseCurrency', 'purchaseDate', 'folderId', 'language', 'gradeCompany', 'gradeLabel', 'gradeCert'].includes(failure.field ?? '') ? failure.code : null} />
        {saved && <Notice role="status" icon={CheckCircle2}>{t('saved', saved)}</Notice>}
        <StickySubmit disabled={pending} label={t('submit')} hint={t('submitHint')} />
      </div>
      <MergeDialog name={duplicate?.name ?? ''} existing={duplicate?.quantity ?? 0} adding={state.quantity} open={!!duplicate} pending={pending}
        onConfirm={() => { void merge(); }} onCancel={() => { cancelMerge(); focusNumber(); }} />
    </form>
    </>
  );
}
