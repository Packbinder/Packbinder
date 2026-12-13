'use client';
import { CircleCheck, ClipboardCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { ActionResult } from '@/app/_lib/errors';
import { useScopedActions, type ScopedAction } from './scoped-action';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Notice } from '@/components/ui/notice';
import { CheckInput } from '@/components/ui/radio';
import { useRouter } from '@/i18n/navigation';
import { useAdminCall } from './admin-call';
import { FormAlert } from './form-alert';
import { Field } from './form-field';
import { RowHead } from './row-head';
import { useActionForm } from './use-action-form';
import { EmptyNote, EmptyState } from './states';

type Subject = { kind: 'own_product' | 'candidate'; id: string };
type Outcome = 'promoted' | 'merged' | 'needs-admin' | 'recorded';
export type Trait = 'set' | 'number' | 'variants' | 'key' | 'category';
/** Ein Eintrag „noch nicht eingeordnet“ (Spec §6): nur, was angelegt wurde; nie Eigentümer oder Rohdaten der Quelle. */
export type UnclassifiedRow = {
  id: string; subjectKind: Subject['kind']; kind: 'card' | 'sealed'; name: string; game: string; detail: string; confirmations: number;
  missing: Trait[]; complete?: { setId: string | null; number: string; variants: string[]; sets: { id: string; label: string }[]; variantOptions: { id: string; label: string }[] };
};
export type ConfirmedRow = {
  id: string; subjectKind: Subject['kind']; kind: 'card' | 'sealed'; name: string; game: string; detail: string; confirmations: number;
  merged: boolean; retired: boolean; itemId: string;
};
export type UnclassifiedActions = {
  approve: ScopedAction<[Subject], { outcome: Outcome }>; reject: ScopedAction<[Subject], object>; complete: ScopedAction<[string, FormData], object>;
};
export type ConfirmedActions = { revoke: ScopedAction<[Subject], object>; retire: ScopedAction<[string], object> };
type BoundUnclassified = {
  approve: (subject: Subject) => Promise<ActionResult<{ outcome: Outcome }>>;
  reject: (subject: Subject) => Promise<ActionResult<object>>;
  complete: (candidateId: string, data: FormData) => Promise<ActionResult<object>>;
};
type BoundConfirmed = { revoke: (subject: Subject) => Promise<ActionResult<object>>; retire: (itemId: string) => Promise<ActionResult<object>> };

const TRAIT_KEYS = { set: 'missingSet', number: 'missingNumber', variants: 'missingVariants', key: 'missingKey', category: 'missingCategory' } as const;
const OUTCOME_KEYS = { promoted: 'approvedPromoted', merged: 'approvedMerged', 'needs-admin': 'approvedNeedsWork', recorded: 'approvedRecorded' } as const;

function Result({ text }: { text: string | null }) {
  return <Notice role="status" aria-live="polite" srOnly={!text} icon={text ? CircleCheck : undefined}>{text}</Notice>;
}

function CompleteForm({ row, action, onDone }: { row: UnclassifiedRow; action: BoundUnclassified['complete']; onDone: () => void }) {
  const t = useTranslations('admin');
  const router = useRouter();
  const { formRef, onSubmit, pending, failure } = useActionForm(`admin-complete-${row.id}`, data => action(row.id, data), () => { onDone(); router.refresh(); });
  const data = row.complete!;
  const id = (field: string) => `complete-${row.id}-${field}`;
  return (
    <form ref={formRef} onSubmit={onSubmit} className="grid gap-3 border-t border-border/40 pt-3" noValidate>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id={id('set')} label={t('completeSet')}>
          <NativeSelect id={id('set')} name="setId" defaultValue={data.setId ?? ''}>
            <option value="">{t('completeKeep')}</option>
            {data.sets.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
          </NativeSelect>
        </Field>
        <Field id={id('number')} label={t('completeNumber')}>
          <Input id={id('number')} name="number" autoComplete="off" maxLength={20} defaultValue={data.number} />
        </Field>
      </div>
      {data.variantOptions.length > 0 && (
        <fieldset className="grid gap-1.5">
          <legend className="mb-1 text-small font-normal">{t('completeVariants')}</legend>
          <div className="flex flex-wrap gap-3">
            {data.variantOptions.map(v => (
              <label key={v.id} className="flex items-center gap-2 text-small">
                <CheckInput name="variants" value={v.id} defaultChecked={data.variants.includes(v.id)} />{v.label}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <FormAlert code={failure?.code} />
      <Button type="submit" variant="secondary" className="w-full sm:w-fit" disabled={pending}>{t('completeSave')}</Button>
    </form>
  );
}

function UnclassifiedItem({ row, actions, notify }: { row: UnclassifiedRow; actions: BoundUnclassified; notify: (text: string) => void }) {
  const t = useTranslations('admin');
  const { run, pending, failure } = useAdminCall();
  const [editing, setEditing] = useState(false);
  const name = row.name || t('noName');
  const subject = { kind: row.subjectKind, id: row.id };
  return (
    <Card variant="row" as="li" className="grid gap-3 py-4">
      <RowHead title={name} detail={row.detail}>
        <div className="flex flex-wrap gap-1.5">
          <Badge variant={row.subjectKind === 'candidate' ? 'secondary' : 'accent'}>{t(row.subjectKind === 'candidate' ? 'candidate' : 'ownProduct')}</Badge>
          <Badge variant="outline">{t('confirmations', { count: row.confirmations })}</Badge>
        </div>
      </RowHead>
      {row.missing.length > 0 && (
        <ul aria-label={t('missingLabel')} className="flex flex-wrap gap-1.5">
          {row.missing.map(m => <li key={m}><Badge variant="destructive">{t(TRAIT_KEYS[m])}</Badge></li>)}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" disabled={pending} aria-label={t('approveItem', { name })}
          onClick={() => void run(() => actions.approve(subject), data => notify(t(OUTCOME_KEYS[data.outcome], { name })))}>
          {t('approve')}
        </Button>
        <Button size="sm" variant="outline" disabled={pending} aria-label={t('rejectItem', { name })}
          onClick={() => void run(() => actions.reject(subject), () => notify(t(row.subjectKind === 'candidate' ? 'rejectedCandidate' : 'rejectedOwn', { name })))}>
          {t('reject')}
        </Button>
        {row.complete && (
          <Button size="sm" variant="ghost" aria-expanded={editing} aria-label={t('completeItem', { name })} onClick={() => setEditing(v => !v)}>
            {t('complete')}
          </Button>
        )}
      </div>
      <FormAlert code={failure} />
      {editing && row.complete && <CompleteForm row={row} action={actions.complete} onDone={() => { setEditing(false); notify(t('completed', { name })); }} />}
    </Card>
  );
}

/** Liste „noch nicht eingeordnet“ (Spec §6, Plan M5 C2): Freigeben über dieselbe Logik wie „Prüfen“, Ablehnen, Ergänzen. */
export function UnclassifiedList({ rows, actions: scoped }: { rows: UnclassifiedRow[]; actions: UnclassifiedActions }) {
  const t = useTranslations('admin');
  const actions = useScopedActions(scoped)!;
  const [notice, setNotice] = useState<string | null>(null);
  return (
    <div className="grid gap-3">
      <Result text={notice} />
      {rows.length ? (
        <ul aria-label={t('unclassified')} className="grid gap-3">
          {rows.map(row => <UnclassifiedItem key={`${row.subjectKind}-${row.id}`} row={row} actions={actions} notify={setNotice} />)}
        </ul>
      ) : <EmptyState icon={ClipboardCheck} title={t('unclassifiedEmpty')} />}
    </div>
  );
}

function ConfirmedItem({ row, actions, notify }: { row: ConfirmedRow; actions: BoundConfirmed; notify: (text: string) => void }) {
  const t = useTranslations('admin');
  const { run, pending, failure } = useAdminCall();
  const name = row.name || t('noName');
  const canRevoke = row.subjectKind === 'own_product' || row.confirmations > 0;
  return (
    <Card variant="row" as="li" className="grid gap-3 py-4">
      <RowHead title={name} detail={row.detail}>
        <div className="flex flex-wrap gap-1.5">
          <Badge variant={row.subjectKind === 'candidate' ? 'secondary' : 'accent'}>{t(row.subjectKind === 'candidate' ? 'candidate' : 'ownProduct')}</Badge>
          {row.merged && <Badge variant="outline">{t('merged')}</Badge>}
          {row.retired && <Badge variant="muted">{t('retired')}</Badge>}
          <Badge variant="outline">{t('confirmations', { count: row.confirmations })}</Badge>
        </div>
      </RowHead>
      <div className="flex flex-wrap gap-2">
        {canRevoke && (
          <Button size="sm" variant="outline" disabled={pending} aria-label={t('revokeItem', { name })}
            onClick={() => void run(() => actions.revoke({ kind: row.subjectKind, id: row.id }), () => notify(t('revoked', { name })))}>
            {t('revoke')}
          </Button>
        )}
        {!row.retired && (
          <Button size="sm" variant="outline" disabled={pending} aria-label={t('retireItem', { name })}
            onClick={() => void run(() => actions.retire(row.itemId), () => notify(t('retiredDone', { name })))}>
            {t('retire')}
          </Button>
        )}
      </div>
      <FormAlert code={failure} />
    </Card>
  );
}

/** Liste „bestätigt“ (Plan M5 C2): Rücknahme gibt ein eigenes Produkt dem Eigentümer zurück, Stilllegen markiert das Objekt. */
export function ConfirmedList({ rows, actions: scoped }: { rows: ConfirmedRow[]; actions: ConfirmedActions }) {
  const t = useTranslations('admin');
  const actions = useScopedActions(scoped)!;
  const [notice, setNotice] = useState<string | null>(null);
  return (
    <div className="grid gap-3">
      <Result text={notice} />
      {rows.length ? (
        <ul aria-label={t('confirmed')} className="grid gap-3">
          {rows.map(row => <ConfirmedItem key={`${row.subjectKind}-${row.id}`} row={row} actions={actions} notify={setNotice} />)}
        </ul>
      ) : <EmptyNote>{t('confirmedEmpty')}</EmptyNote>}
    </div>
  );
}
