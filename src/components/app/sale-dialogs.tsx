'use client';
import { HandCoins, ReceiptText, Undo2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { useRouter } from '@/i18n/navigation';
import { ConfirmDialog, DialogForm, TriggerDialog } from './dialogs';
import { minorToInput } from './entry-save';
import { FormAlert, useFieldErrors } from './form-alert';
import { Field } from './form-field';
import { todayForInput } from './opening-view-lines';
import { useScopedAction, type ScopedAction } from './scoped-action';
import { useActionForm } from './use-action-form';
import { useFormScope } from './form-scope';
import { hasSavedForm } from './form-state';

/** Verkauf eines Postens für „Verkauf bearbeiten“ (Spec Verkaufen §1); Datum ist der Status-Wechsel. */
export type SaleData = { date: string | null; priceMinor: number | null; currency: string | null; feesMinor: number | null; platform: string | null };
export type SaleScopedActions = {
  sell: ScopedAction<[id: string, data: FormData], { id: string }>;
  update: ScopedAction<[id: string, data: FormData], object>;
  unsell: ScopedAction<[id: string], { id: string }>;
};
type SaleEntry = { id: string; name: string; quantity: number; note: string; purchaseCurrency: string; currencies: string[] };


/** Felder des Verkaufs: Stückzahl (nur bei Menge > 1), Datum, Preis je Stück mit Währung, Gebühren, Plattform, Notiz; Fehler am Feld. */
function SaleFields({ entry, sale, failure, withQuantity, timezone }: {
  entry: SaleEntry; sale?: SaleData; failure: { code: string; field?: string } | null; withQuantity: boolean; timezone: string;
}) {
  const t = useTranslations('collection');
  const locale = useLocale();
  const id = (field: string) => `sale-${entry.id}-${field}`;
  const { error: fieldError, invalid } = useFieldErrors(failure, id);
  const currencies = [...new Set([...entry.currencies, entry.purchaseCurrency, ...(sale?.currency ? [sale.currency] : [])])];
  return (
    <div className="grid grid-cols-2 gap-3">
      {withQuantity && (
        <Field id={id('quantity')} label={t('sellQuantity', { max: entry.quantity })} error={fieldError('quantity')} className="col-span-2">
          <Input id={id('quantity')} name="quantity" type="number" inputMode="numeric" min={1} max={entry.quantity} required defaultValue={1} className="w-32" {...invalid('quantity')} />
        </Field>
      )}
      <Field id={id('saleDate')} label={t('saleDate')} error={fieldError('saleDate')}>
        <Input id={id('saleDate')} name="saleDate" type="date" required defaultValue={sale?.date ?? todayForInput(timezone)} {...invalid('saleDate')} />
      </Field>
      <Field id={id('salePlatform')} label={t('salePlatform')} error={fieldError('salePlatform')}>
        <Input id={id('salePlatform')} name="salePlatform" maxLength={60} autoComplete="off" placeholder={t('salePlatformPlaceholder')} defaultValue={sale?.platform ?? ''} {...invalid('salePlatform')} />
      </Field>
      <Field id={id('salePrice')} label={t('salePrice')} error={fieldError('salePrice')}>
        <div className="flex gap-2">
          <Input id={id('salePrice')} name="salePrice" inputMode="decimal" autoComplete="off" defaultValue={minorToInput(sale?.priceMinor ?? null, locale)} className="min-w-0" {...invalid('salePrice')} />
          <NativeSelect id={id('saleCurrency')} name="saleCurrency" aria-label={t('saleCurrency')} defaultValue={sale?.currency ?? entry.purchaseCurrency} className="w-24 shrink-0">
            {currencies.map(c => <option key={c} value={c}>{c}</option>)}
          </NativeSelect>
        </div>
      </Field>
      <Field id={id('saleFees')} label={t('saleFees')} hint={t('saleFeesHint')} error={fieldError('saleFees')}>
        <Input id={id('saleFees')} name="saleFees" inputMode="decimal" autoComplete="off" defaultValue={minorToInput(sale?.feesMinor ?? null, locale)} {...invalid('saleFees')} />
      </Field>
      <Field id={id('note')} label={t('note')} error={fieldError('note')} className="col-span-2">
        <Textarea compact id={id('note')} name="note" maxLength={500} rows={2} defaultValue={entry.note} {...invalid('note')} />
      </Field>
    </div>
  );
}

const sellFormId = (id: string) => `entry-sell-${id}`;
const saleFormId = (id: string) => `entry-sale-${id}`;
/**
 * Ein gespeicherter Entwurf (abgelaufene Sitzung, Sprachwechsel) öffnet den Dialog am sichtbaren Knopf (Liste am Handy oder
 * Tabelle) wieder; das Formular hängt erst im Dialog ein und setzt ihn dort ein, wie bei „Bearbeiten“ (Codeprüfung 02.11.2026).
 */
function useReopenDraft(formId: string, setOpen: (open: boolean) => void) {
  const trigger = useRef<HTMLButtonElement>(null);
  const scope = useFormScope();
  useEffect(() => { if (hasSavedForm(formId, scope) && trigger.current?.offsetParent) setOpen(true); }, [formId, scope, setOpen]);
  return trigger;
}

function SellForm({ entry, actions, timezone, onDone }: { entry: SaleEntry; actions: SaleScopedActions; timezone: string; onDone: () => void }) {
  const sell = useScopedAction(actions.sell);
  const t = useTranslations('collection');
  const { formRef, onSubmit, pending, failure } = useActionForm(sellFormId(entry.id), data => sell(entry.id, data), onDone);
  return (
    <DialogForm ref={formRef} onSubmit={onSubmit} noValidate title={t('sellTitle', { name: entry.name })} body={t('sellBody')} pending={pending} submit={t('sellSubmit')}>
      <FormAlert code={failure && !failure.field ? failure.code : null} />
      <SaleFields entry={entry} failure={failure} withQuantity={entry.quantity > 1} timezone={timezone} />
    </DialogForm>
  );
}

/** „Verkaufen“ an einem aktiven Posten (Karte oder Sealed); bei Menge > 1 wird geteilt. */
export function SellDialog({ entry, actions, timezone }: { entry: SaleEntry; actions: SaleScopedActions; timezone: string }) {
  const t = useTranslations('collection');
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const trigger = useReopenDraft(sellFormId(entry.id), setOpen);
  return (
    <TriggerDialog open={open} onOpenChange={setOpen}
      trigger={<Button ref={trigger} variant="quiet" size="icon-sm" aria-label={t('sellEntry', { name: entry.name })}><HandCoins aria-hidden /></Button>}>
      <SellForm entry={entry} actions={actions} timezone={timezone} onDone={() => { setOpen(false); router.refresh(); }} />
    </TriggerDialog>
  );
}

function SaleEditForm({ entry, sale, actions, timezone, onDone }: { entry: SaleEntry; sale: SaleData; actions: SaleScopedActions; timezone: string; onDone: () => void }) {
  const update = useScopedAction(actions.update);
  const t = useTranslations('collection');
  const tc = useTranslations('common');
  const { formRef, onSubmit, pending, failure } = useActionForm(saleFormId(entry.id), data => update(entry.id, data), onDone);
  return (
    <DialogForm ref={formRef} onSubmit={onSubmit} noValidate title={t('saleEditTitle', { name: entry.name })} body={t('saleEditBody')} pending={pending} submit={tc('save')}>
      <FormAlert code={failure && !failure.field ? failure.code : null} />
      <SaleFields entry={entry} sale={sale} failure={failure} withQuantity={false} timezone={timezone} />
    </DialogForm>
  );
}

/** „Verkauf bearbeiten“ und „Doch nicht verkauft“ an einem verkauften Posten; Menge, Kaufpreis und Objekt bleiben gesperrt. */
export function SoldActions({ entry, sale, actions, timezone }: { entry: SaleEntry; sale: SaleData; actions: SaleScopedActions; timezone: string }) {
  const unsell = useScopedAction(actions.unsell);
  const t = useTranslations('collection');
  const router = useRouter();
  const [editOpen, setEditOpen] = useState(false);
  const [undoOpen, setUndoOpen] = useState(false);
  const editTrigger = useReopenDraft(saleFormId(entry.id), setEditOpen);
  const { formRef: undoRef, onSubmit: onUndo, pending: undoPending, failure: undoFailure } = useActionForm(`entry-unsell-${entry.id}`, () => unsell(entry.id), () => { setUndoOpen(false); router.refresh(); });
  return (
    <>
      <TriggerDialog open={editOpen} onOpenChange={setEditOpen}
        trigger={<Button ref={editTrigger} variant="quiet" size="icon-sm" aria-label={t('saleEdit', { name: entry.name })}><ReceiptText aria-hidden /></Button>}>
        <SaleEditForm entry={entry} sale={sale} actions={actions} timezone={timezone} onDone={() => { setEditOpen(false); router.refresh(); }} />
      </TriggerDialog>
      <ConfirmDialog open={undoOpen} onOpenChange={setUndoOpen} trigger={<Button variant="quiet" size="icon-sm" aria-label={t('unsell', { name: entry.name })}><Undo2 aria-hidden /></Button>}
        ref={undoRef} onSubmit={onUndo} pending={undoPending} failure={undoFailure?.code} title={t('unsellTitle', { name: entry.name })} body={t('unsellBody')} submit={t('unsellConfirm')} />
    </>
  );
}
