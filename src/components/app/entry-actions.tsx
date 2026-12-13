'use client';
import { PackageCheck, Pencil, Send, Trash2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { useRouter } from '@/i18n/navigation';
import { ConfirmDialog, DialogForm, TriggerDialog } from './dialogs';
import { languageOptions, useConditionOptions, variantOptions } from './entry-traits';
import { FormAlert, useFieldErrors } from './form-alert';
import { GradeFields } from './grade-fields';
import { Field, SelectField } from './form-field';
import { useFormScope } from './form-scope';
import { hasSavedForm } from './form-state';
import { useScopedAction, type ScopedAction } from './scoped-action';
import { useActionForm } from './use-action-form';
import { PriceInput } from './entry-save';
import { EntryPhoto } from './entry-photo';
import { SellDialog, SoldActions, type SaleData, type SaleScopedActions } from './sale-dialogs';

export type EditableEntry = {
  id: string; name: string; kind: 'card' | 'sealed'; quantity: number; language: string; condition: string; variant: string | null;
  purchaseMinor: number | null; purchaseCurrency: string; purchaseDate: string | null; folderId: string | null; note: string;
  languages: string[]; variants: { id: string; label: string }[];
  /** Kontowährungen; zur Wahl stehen sie und die bisherige Kaufpreis-Währung (Umstellen ohne Umrechnung, Plan Preise T4.7a). */
  currencies: string[];
  /** Eigenes Produkt aus dem Konto-Import, noch nicht zur Prüfung gegeben (Spec Umzug §2.2). */
  ownProductId?: string | null; reviewHeld?: boolean;
  /** Grading (Spec Grading §3), nur Karten. */ gradeCompany?: string | null; gradeLabel?: string | null; gradeCert?: string | null;
};
export type EntryActionsProps = {
  entry: EditableEntry; folders: { id: string; name: string }[];
  update: ScopedAction<[id: string, data: FormData], object>; remove: ScopedAction<[id: string], object>;
  /** „Zur Prüfung geben“ für zurückgehaltene eigene Produkte (ID des Produkts). */
  release?: ScopedAction<[id: string], object>;
  /** Eigenes Foto (Spec Bilder B4): vorhanden oder nicht, und die Action zum Entfernen. */
  photo?: { has: boolean; remove: ScopedAction<[id: string], object>; release?: { pending: boolean; action: ScopedAction<[string, boolean], object> } };
  /**
   * Verkaufen (Spec Verkaufen §1): am aktiven Posten „Verkaufen“, am verkauften „Verkauf bearbeiten“ und „Doch nicht verkauft“ statt
   * „Bearbeiten“ (Menge, Kaufpreis und Objekt sind dann gesperrt).
   */
  sale?: { actions: SaleScopedActions; timezone: string; status: 'active' | 'opened' | 'sold' | 'ordered'; data: SaleData | null };
  /** „Eingetroffen“ am bestellten Posten (Spec Bestellt §2); bei Menge > 1 mit Stückzahl. */
  arrive?: ScopedAction<[id: string, data: FormData], { id: string }>;
};

/**
 * Formular „Posten bearbeiten“ im Dialog. Der Persistenz-Hook hängt an diesem Formular: Es entsteht beim Öffnen und setzt
 * einen gespeicherten Entwurf ein (Sprachwechsel, abgelaufene Sitzung beim Speichern).
 */
function EditEntryForm({ entry, folders, update: scopedUpdate, onSaved }: Omit<EntryActionsProps, 'remove'> & { onSaved: () => void }) {
  const update = useScopedAction(scopedUpdate);
  const t = useTranslations('collection');
  const ta = useTranslations('add');
  const tc = useTranslations('common');
  const conditions = useConditionOptions();
  const locale = useLocale();
  const { formRef: editRef, onSubmit: onEdit, pending: editPending, failure: editFailure } = useActionForm(editFormId(entry.id), data => update(entry.id, data), onSaved);
  const id = (field: string) => `entry-${entry.id}-${field}`;
  const { error: fieldError, invalid } = useFieldErrors(editFailure, id);
  const price = entry.purchaseMinor === null ? '' : (entry.purchaseMinor / 100).toFixed(2).replace('.', locale === 'de' ? ',' : '.');
  const currencies = [...new Set([...entry.currencies, entry.purchaseCurrency])];
  return (
    <DialogForm ref={editRef} onSubmit={onEdit} noValidate title={t('editTitle', { name: entry.name })} body={t('editBody')} pending={editPending} submit={tc('save')}>
      <FormAlert code={editFailure && !editFailure.field ? editFailure.code : null} />
      <div className="grid grid-cols-2 gap-3">
        <Field id={id('quantity')} label={ta('quantity')} error={fieldError('quantity')}>
          <Input id={id('quantity')} name="quantity" type="number" inputMode="numeric" min={1} max={10000} required defaultValue={entry.quantity} {...invalid('quantity')} />
        </Field>
        {entry.kind === 'card' && <SelectField id={id('variant')} label={ta('variant')} error={fieldError('variant')} name="variant" defaultValue={entry.variant ?? ''} {...invalid('variant')} options={variantOptions(entry.variants)} />}
        <SelectField id={id('language')} label={ta('language')} error={fieldError('language')} name="language" defaultValue={entry.language} {...invalid('language')} options={languageOptions(entry.languages)} />
        <SelectField id={id('condition')} label={ta('condition')} error={fieldError('condition')} name="condition" defaultValue={entry.condition} {...invalid('condition')} options={conditions(entry.kind)} />
        <Field id={id('purchasePrice')} label={ta('price')} error={fieldError('purchasePrice')}>
          <PriceInput id={id('purchasePrice')} name="purchasePrice" placeholder={ta('pricePlaceholder')} defaultValue={price} {...invalid('purchasePrice')}
            currencyId={id('purchaseCurrency')} currencies={currencies} defaultCurrency={entry.purchaseCurrency} />
        </Field>
        <Field id={id('purchaseDate')} label={ta('date')} error={fieldError('purchaseDate')}>
          <Input id={id('purchaseDate')} name="purchaseDate" type="date" defaultValue={entry.purchaseDate ?? ''} {...invalid('purchaseDate')} />
        </Field>
        <Field id={id('folderId')} label={ta('folder')} className="col-span-2">
          <NativeSelect id={id('folderId')} name="folderId" defaultValue={entry.folderId ?? ''}>
            <option value="">{t('noFolder')}</option>
            {folders.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
          </NativeSelect>
        </Field>
        <Field id={id('note')} label={t('note')} error={fieldError('note')} className="col-span-2">
          <Textarea compact id={id('note')} name="note" maxLength={500} rows={2} defaultValue={entry.note} {...invalid('note')} />
        </Field>
        {entry.kind === 'card' && <GradeFields idOf={id} values={entry} errorOf={fieldError} invalid={invalid} className="col-span-2" />}
      </div>
    </DialogForm>
  );
}

const editFormId = (id: string) => `entry-edit-${id}`;

/** Zurückgehaltenes eigenes Produkt zur Prüfung geben (Spec Umzug §2.2), mit Rückfrage. */
function ReleaseProduct({ entry, release: scopedRelease }: { entry: EditableEntry; release: ScopedAction<[id: string], object> }) {
  const release = useScopedAction(scopedRelease);
  const t = useTranslations('collection');
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { formRef, onSubmit, pending, failure } = useActionForm(`entry-release-${entry.id}`, () => release(entry.ownProductId!), () => { setOpen(false); router.refresh(); });
  return (
    <ConfirmDialog open={open} onOpenChange={setOpen} trigger={<Button variant="quiet" size="icon-sm" aria-label={t('releaseProduct', { name: entry.name })}><Send aria-hidden /></Button>}
      ref={formRef} onSubmit={onSubmit} pending={pending} failure={failure?.code} title={t('releaseTitle', { name: entry.name })} body={t('releaseBody')} submit={t('releaseConfirm')} />
  );
}

/** „Eingetroffen“ (Spec Bestellt §2): die Stück zählen ab heute zum Bestand, Kaufpreis und -datum bleiben. */
function ArriveDialog({ entry, arrive: scopedArrive }: { entry: EditableEntry; arrive: ScopedAction<[id: string, data: FormData], { id: string }> }) {
  const arrive = useScopedAction(scopedArrive);
  const t = useTranslations('collection');
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { formRef, onSubmit, pending, failure } = useActionForm(`entry-arrive-${entry.id}`, data => arrive(entry.id, data), () => { setOpen(false); router.refresh(); });
  const id = (field: string) => `arrive-${entry.id}-${field}`;
  const { error: fieldError, invalid } = useFieldErrors(failure, id);
  return (
    <TriggerDialog open={open} onOpenChange={setOpen} trigger={<Button variant="quiet" size="icon-sm" aria-label={t('arriveEntry', { name: entry.name })}><PackageCheck aria-hidden /></Button>}>
      <DialogForm ref={formRef} onSubmit={onSubmit} noValidate title={t('arriveTitle', { name: entry.name })} body={t('arriveBody')} pending={pending} submit={t('arriveSubmit')}>
        <FormAlert code={failure && !failure.field ? failure.code : null} />
        {entry.quantity > 1 && (
          <Field id={id('quantity')} label={t('arriveQuantity', { max: entry.quantity })} error={fieldError('quantity')}>
            <Input id={id('quantity')} name="quantity" type="number" inputMode="numeric" min={1} max={entry.quantity} required defaultValue={entry.quantity} className="w-32" {...invalid('quantity')} />
          </Field>
        )}
      </DialogForm>
    </TriggerDialog>
  );
}

/** Posten bearbeiten und löschen (Spec §8.4), je ein Dialog; Schreiben nur über die Server Actions. */
export function EntryActions({ entry, folders, update, remove: scopedRemove, release, photo, sale, arrive }: EntryActionsProps) {
  const remove = useScopedAction(scopedRemove);
  const t = useTranslations('collection');
  const tc = useTranslations('common');
  const router = useRouter();
  const trigger = useRef<HTMLButtonElement>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const scope = useFormScope();
  const { formRef: deleteRef, onSubmit: onDelete, pending: deletePending, failure: deleteFailure } = useActionForm(`entry-delete-${entry.id}`, () => remove(entry.id), () => { setDeleteOpen(false); router.refresh(); });
  // Liegt ein gespeicherter Entwurf vor, öffnet der sichtbare Knopf (Liste am Handy oder Tabelle) den Dialog wieder.
  useEffect(() => {
    if (hasSavedForm(editFormId(entry.id), scope) && trigger.current?.offsetParent) setEditOpen(true);
  }, [entry.id, scope]);
  return (
    <>
      {release && entry.reviewHeld && entry.ownProductId && <ReleaseProduct entry={entry} release={release} />}
      {photo && <EntryPhoto entryId={entry.id} name={entry.name} has={photo.has} remove={photo.remove} release={photo.release} />}
      {sale?.status === 'ordered' && arrive && <ArriveDialog entry={entry} arrive={arrive} />}
      {sale?.status === 'active' && <SellDialog entry={entry} actions={sale.actions} timezone={sale.timezone} />}
      {sale?.status === 'sold' && sale.data ? <SoldActions entry={entry} sale={sale.data} actions={sale.actions} timezone={sale.timezone} /> : (
        <TriggerDialog open={editOpen} onOpenChange={setEditOpen}
          trigger={<Button ref={trigger} variant="quiet" size="icon-sm" aria-label={t('editEntry', { name: entry.name })}><Pencil aria-hidden /></Button>}>
          <EditEntryForm entry={entry} folders={folders} update={update} onSaved={() => { setEditOpen(false); router.refresh(); }} />
        </TriggerDialog>
      )}
      <ConfirmDialog open={deleteOpen} onOpenChange={setDeleteOpen} trigger={<Button variant="quiet" size="icon-sm" aria-label={t('deleteEntry', { name: entry.name })}><Trash2 aria-hidden /></Button>}
        ref={deleteRef} onSubmit={onDelete} pending={deletePending} failure={deleteFailure?.code} variant="destructive"
        title={t('deleteTitle', { name: entry.name })} body={t('deleteBody')} submit={tc('delete')} />
    </>
  );
}
