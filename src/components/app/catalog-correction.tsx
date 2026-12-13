'use client';
import { PenLine, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { proposeCorrectionAction, withdrawCorrectionAction } from '@/app/_lib/correction-actions';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { StatusNote } from '@/components/ui/status-note';
import { Textarea } from '@/components/ui/textarea';
import { useRouter } from '@/i18n/navigation';
import { DialogForm, TriggerDialog } from './dialogs';
import { FormAlert } from './form-alert';
import { Field, SelectField } from './form-field';
import { Section } from './page-header';
import { callAction, useScopedAction, type ScopedAction } from './scoped-action';
import { useActionForm } from './use-action-form';

// Katalog korrigieren (Spec Katalog korrigieren §3): Vorschlag an der Katalogzeile, Bestätigen unter „Prüfen“, Verwalten in der Verwaltung.
/** Was die Katalogzeile zum Korrigieren braucht: heutige Rohwerte, fehlende Varianten, Seltenheiten des Spiels und eigene offene Vorschläge. */
export type CorrectionTarget = {
  itemId: string; name: string; kind: 'card' | 'sealed';
  current: { nameEn: string; nameDe: string | null; number: string | null; rarity: string | null };
  missingVariants: { id: string; label: string }[]; rarities: string[]; pending: { id: string; field: string; value: string }[];
};
const SCALAR = { card: ['nameEn', 'nameDe', 'number', 'rarity'], sealed: ['nameEn'] } as const;
const MAX: Record<string, number> = { nameEn: 200, nameDe: 200, number: 20, rarity: 60 };

/** Bezeichnung eines Feldes; `variant:<id>` mit dem Namen der Variante. */
function useFieldLabel(variants: { id: string; label: string }[] = []) {
  const t = useTranslations('correction');
  return (field: string) => field.startsWith('variant:')
    ? t('fieldVariant', { variant: variants.find(v => `variant:${v.id}` === field)?.label ?? field.slice('variant:'.length) })
    : t(`field.${field as 'nameEn'}`);
}

/** Felder des Dialogs: Feld, heutiger Wert, neuer Wert (nicht bei Varianten) und Notiz. */
export function CorrectionForm({ target, field, onField, pending }: { target: CorrectionTarget; field: string; onField: (field: string) => void; pending: boolean }) {
  const t = useTranslations('correction');
  const label = useFieldLabel(target.missingVariants);
  const options = [...SCALAR[target.kind].map(f => ({ value: f, label: label(f) })), ...(target.kind === 'card' ? target.missingVariants.map(v => ({ value: `variant:${v.id}`, label: label(`variant:${v.id}`) })) : [])];
  const variant = field.startsWith('variant:');
  const current = variant ? null : target.current[field as keyof CorrectionTarget['current']];
  return (
    <fieldset className="grid gap-3" disabled={pending}>
      <SelectField id={`correction-field-${target.itemId}`} name="field" label={t('fieldLabel')} value={field} onChange={e => onField(e.target.value)} options={options} />
      {!variant && <p className="text-small text-muted-foreground">{t('today', { value: current || t('empty') })}</p>}
      {!variant && (
        <Field id={`correction-value-${target.itemId}`} label={t('valueLabel')} hint={field === 'nameDe' ? t('valueHintNameDe') : undefined}>
          <Input id={`correction-value-${target.itemId}`} name="value" key={field} defaultValue={current ?? ''} maxLength={MAX[field]} required={field !== 'nameDe'} autoComplete="off"
            {...(field === 'rarity' && target.rarities.length ? { list: `correction-rarities-${target.itemId}` } : {})} />
        </Field>
      )}
      {field === 'rarity' && !!target.rarities.length && <datalist id={`correction-rarities-${target.itemId}`}>{target.rarities.map(r => <option key={r} value={r} />)}</datalist>}
      {variant && <p className="text-small text-muted-foreground">{t('variantHint')}</p>}
      <Field id={`correction-note-${target.itemId}`} label={t('noteLabel')} hint={t('noteHint')}>
        <Textarea id={`correction-note-${target.itemId}`} name="note" compact rows={2} maxLength={500} />
      </Field>
    </fieldset>
  );
}

/** Eigener offener Vorschlag an der Zeile mit „Zurückziehen“. */
function PendingCorrection({ target, proposal }: { target: CorrectionTarget; proposal: CorrectionTarget['pending'][number] }) {
  const t = useTranslations('correction');
  const label = useFieldLabel(target.missingVariants);
  const withdraw = useScopedAction(withdrawCorrectionAction);
  const router = useRouter();
  const [pending, setPending] = useState(false); const [failure, setFailure] = useState<string | null>(null);
  const fieldName = label(proposal.field);
  const value = proposal.field.startsWith('variant:') ? fieldName : `${fieldName}: ${proposal.value || t('empty')}`;
  return (
    <span className="flex flex-wrap items-center gap-1 text-note">
      <Badge variant="outline">{t('pending')}</Badge><span className="text-muted-foreground wrap-anywhere">{value}</span>
      <Button type="button" variant="quiet" size="icon-sm" aria-label={t('withdrawLabel', { field: fieldName })} title={t('withdraw')} disabled={pending}
        onClick={async () => { setPending(true); setFailure(null); await callAction(() => withdraw(proposal.id), () => router.refresh(), setFailure); setPending(false); }}>
        <X aria-hidden />
      </Button>
      <FormAlert code={failure} />
    </span>
  );
}

/** Symbolknopf „Korrigieren: <Name>“ an der Katalogzeile mit Dialog; darunter eigene offene Vorschläge. */
export function CorrectButton({ target }: { target: CorrectionTarget }) {
  const t = useTranslations('correction');
  const router = useRouter();
  const propose = useScopedAction(proposeCorrectionAction);
  const [open, setOpen] = useState(false);
  const [field, setField] = useState<string>('nameEn');
  const { formRef, onSubmit, pending, failure } = useActionForm(`correction-${target.itemId}`, form => propose(target.itemId, form), () => { setOpen(false); router.refresh(); });
  return (
    <span className="grid justify-items-end gap-1">
      <TriggerDialog open={open} onOpenChange={setOpen} trigger={
        <Button type="button" variant="quiet" size="icon-sm" aria-label={t('open', { name: target.name })} title={t('openTitle')}><PenLine aria-hidden /></Button>}>
        <DialogForm ref={formRef} onSubmit={onSubmit} title={t('title', { name: target.name })} body={t('lead')} submit={t('submit')} pending={pending}>
          <CorrectionForm target={target} field={field} onField={setField} pending={pending} />
          <FormAlert code={failure?.code} />
        </DialogForm>
      </TriggerDialog>
      {target.pending.map(p => <PendingCorrection key={p.id} target={target} proposal={p} />)}
    </span>
  );
}

/** Ein Korrekturvorschlag unter „Prüfen“: Objekt, Feld, heutiger und vorgeschlagener Wert, Notiz; nie das Konto. */
export type CorrectionReviewRow = { id: string; name: string; game: string; field: string; fieldLabel: string; current: string; value: string; note: string | null };
type Outcome = 'corrected' | 'recorded' | 'needs-admin';
function CorrectionReviewItem({ row, confirm: scoped }: { row: CorrectionReviewRow; confirm: ScopedAction<[id: string], { outcome: Outcome }> }) {
  const t = useTranslations('correction');
  const confirm = useScopedAction(scoped);
  const [pending, setPending] = useState(false); const [done, setDone] = useState<Outcome | null>(null); const [failure, setFailure] = useState<string | null>(null);
  const variant = row.field.startsWith('variant:');
  return (
    <Card as="li" variant="outlined" className="grid gap-3 p-5">
      <div className="grid gap-0.5">
        <p className="font-semibold wrap-anywhere">{row.name}</p>
        <p className="text-small text-muted-foreground">{[row.game, row.fieldLabel].join(', ')}</p>
      </div>
      {!variant && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-small">
          <dt className="text-muted-foreground">{t('currentLabel')}</dt><dd className="wrap-anywhere">{row.current || t('empty')}</dd>
          <dt className="text-muted-foreground">{t('proposedLabel')}</dt><dd className="font-normal wrap-anywhere">{row.value || t('empty')}</dd>
        </dl>
      )}
      {row.note && <p className="text-small wrap-anywhere"><span className="text-muted-foreground">{t('noteShown')} </span>{row.note}</p>}
      {done ? <StatusNote layout="block">{t(`outcome.${done}`)}</StatusNote> : (
        <Button variant="secondary" className="w-full sm:w-fit" disabled={pending} aria-label={t('confirmLabel', { name: row.name })}
          onClick={async () => { setPending(true); setFailure(null); await callAction(() => confirm(row.id), data => setDone(data.outcome), setFailure); setPending(false); }}>
          {t('confirm')}
        </Button>
      )}
      <FormAlert code={failure} />
    </Card>
  );
}
/** Abschnitt „Katalogkorrekturen“ unter „Prüfen“, nur mit offenen Vorschlägen. */
export function CorrectionReviewList({ rows, confirm }: { rows: CorrectionReviewRow[]; confirm: ScopedAction<[id: string], { outcome: Outcome }> }) {
  const t = useTranslations('correction');
  if (!rows.length) return null;
  return (
    <Section id="corrections" title={t('reviewTitle')} description={t('reviewLead')}>
      <ul className="grid gap-3">{rows.map(row => <CorrectionReviewItem key={row.id} row={row} confirm={confirm} />)}</ul>
    </Section>
  );
}

/** Verwaltung: offene Vorschläge verwerfen (auch die mit belegter Nummer), bestätigte Korrekturen zurücknehmen. */
export type AdminProposalRow = CorrectionReviewRow & { needsAdmin: boolean };
export type AdminCorrectionRow = { key: string; itemId: string; field: string; name: string; game: string; fieldLabel: string; value: string; sourceValue: string | null };
function AdminButton({ label, icon, run }: { label: string; icon: 'reject' | 'revert'; run: () => Promise<{ ok: boolean; code?: string }> }) {
  const t = useTranslations('correction');
  const router = useRouter();
  const [pending, setPending] = useState(false); const [failure, setFailure] = useState<string | null>(null);
  return (
    <span className="grid gap-1">
      <Button type="button" variant="outline" size="sm" className="w-full sm:w-fit" disabled={pending} aria-label={label}
        onClick={async () => { setPending(true); setFailure(null); const r = await run(); setPending(false); if (r.ok) router.refresh(); else setFailure(r.code ?? 'unknown'); }}>
        {t(icon === 'reject' ? 'reject' : 'revert')}
      </Button>
      <FormAlert code={failure} />
    </span>
  );
}
export function AdminCorrections({ proposals, corrections, actions }: { proposals: AdminProposalRow[]; corrections: AdminCorrectionRow[];
  actions: { reject: ScopedAction<[id: string], object>; revert: ScopedAction<[itemId: string, field: string], object> } }) {
  const t = useTranslations('correction');
  const reject = useScopedAction(actions.reject); const revert = useScopedAction(actions.revert);
  return (
    <>
      <Section id="correction-proposals" title={t('adminOpenTitle')} description={t('adminOpenLead')}>
        {proposals.length ? <ul className="grid gap-3">{proposals.map(p => (
          <Card as="li" key={p.id} variant="row" className="grid gap-2 py-4">
            <p className="font-semibold wrap-anywhere">{p.name}</p>
            <p className="text-small text-muted-foreground">{[p.game, p.fieldLabel].join(', ')}</p>
            {!p.field.startsWith('variant:') && <p className="text-small wrap-anywhere">{t('change', { from: p.current || t('empty'), to: p.value || t('empty') })}</p>}
            {p.needsAdmin && <StatusNote layout="block">{t('needsAdmin')}</StatusNote>}
            <AdminButton icon="reject" label={t('rejectLabel', { name: p.name })} run={() => reject(p.id)} />
          </Card>))}</ul> : <p className="text-small text-muted-foreground">{t('adminOpenEmpty')}</p>}
      </Section>
      <Section id="corrections-confirmed" title={t('adminDoneTitle')} description={t('adminDoneLead')}>
        {corrections.length ? <ul className="grid gap-3">{corrections.map(c => (
          <Card as="li" key={c.key} variant="row" className="grid gap-2 py-4">
            <p className="font-semibold wrap-anywhere">{c.name}</p>
            <p className="text-small text-muted-foreground">{[c.game, c.fieldLabel].join(', ')}</p>
            {!c.field.startsWith('variant:') && <p className="text-small wrap-anywhere">{t('change', { from: c.sourceValue || t('empty'), to: c.value || t('empty') })}</p>}
            <AdminButton icon="revert" label={t('revertLabel', { name: c.name, field: c.fieldLabel })} run={() => revert(c.itemId, c.field)} />
          </Card>))}</ul> : <p className="text-small text-muted-foreground">{t('adminDoneEmpty')}</p>}
      </Section>
    </>
  );
}
