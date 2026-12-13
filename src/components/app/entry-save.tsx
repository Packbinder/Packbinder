'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ComponentProps, type ReactNode } from 'react';
import type { ActionResult } from '@/app/_lib/errors';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeading } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { CheckInput } from '@/components/ui/radio';
import { useRouter } from '@/i18n/navigation';
import { useErrorText } from './form-alert';
import { Field } from './form-field';
import { useFormScope } from './form-scope';
import { clearForm, PERSIST_EVENT, peekDraft, saveDraft } from './form-state';
import { QuantityStepper } from './quantity-stepper';
import { cn } from '@/lib/utils';

export type AddResult = ActionResult<{ saved: { quantity: number } } | { duplicate: { quantity: number } }>;
export type AddAction = (form: FormData, merge: boolean) => Promise<AddResult>;
export type ScopedAddAction = (scope: string, form: FormData, merge: boolean) => Promise<AddResult>;
// `purchaseCurrency`: Währung des Kaufpreises, vorbelegt mit der Hauptwährung des Kontos (Plan Preise T4.7a).
// `ordered`: „Noch unterwegs“ (Spec Bestellt §2), gilt nur für den nächsten Posten und zählt nicht zu den zuletzt genutzten Werten.
export type Purchase = { quantity: number; purchasePrice: string; purchaseCurrency: string; purchaseDate: string; folderId: string; ordered?: boolean };

/**
 * Speichern eines Postens (Plan M5, B3): gleiche Merkmale führen zur Rückfrage „Menge erhöhen?“ (`merge`), nie zu einem
 * doppelten Posten. Bei abgelaufener Sitzung bleibt der Inhalt (`onExpired`) und es geht zur Anmeldung mit Rücksprung.
 */
export function useEntrySave(add: AddAction, onSaved: (quantity: number, name: string) => void, onExpired: () => void) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<{ code: string; field?: string } | null>(null);
  const [duplicate, setDuplicate] = useState<{ quantity: number; form: FormData; name: string } | null>(null);

  async function run(form: FormData, merge: boolean, name: string) {
    setPending(true); setFailure(null);
    let result: AddResult;
    try { result = await add(form, merge); } catch { result = { ok: false, code: 'unknown' }; }
    setPending(false);
    if (result.ok) {
      if ('duplicate' in result.data) { setDuplicate({ quantity: result.data.duplicate.quantity, form, name }); return; }
      setDuplicate(null); onSaved(result.data.saved.quantity, name); return;
    }
    setDuplicate(null);
    fail(result);
  }
  function fail(result: { code: string; field?: string }) {
    if (result.code === 'UNAUTHORIZED') {
      onExpired();
      router.replace({ pathname: '/sign-in', query: { next: window.location.pathname + window.location.search, expired: '1' } });
      return;
    }
    setFailure({ code: result.code, field: result.field });
  }
  return { pending, failure, fail, duplicate, save: (form: FormData, name: string) => run(form, false, name), merge: () => duplicate && run(duplicate.form, true, duplicate.name), cancelMerge: () => setDuplicate(null) };
}

/** Rückfrage „Menge erhöhen?“: Enter bestätigt (Fokus auf „Menge erhöhen“), Esc bricht ab. */
export function MergeDialog({ name, existing, adding, open, pending, onConfirm, onCancel }: {
  name: string; existing: number; adding: number; open: boolean; pending: boolean; onConfirm: () => void; onCancel: () => void;
}) {
  const t = useTranslations('add');
  const tc = useTranslations('common');
  return (
    <Dialog open={open} onOpenChange={o => { if (!o) onCancel(); }}>
      <DialogContent closeLabel={tc('close')}>
        <DialogHeading title={t('mergeTitle')} body={t('mergeBody', { name, count: existing, total: existing + adding })} />
        <DialogFooter>
          <DialogClose asChild><Button variant="outline">{tc('cancel')}</Button></DialogClose>
          <Button autoFocus disabled={pending} onClick={onConfirm}>{t('mergeConfirm')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Zeichen einer Währung in der Sprache der Seite („€“, „$“); unbekannt bleibt der Code. */
export function useCurrencySymbol(): (currency: string) => string {
  const locale = useLocale();
  return currency => {
    try { return new Intl.NumberFormat(locale, { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }).formatToParts(0).find(p => p.type === 'currency')?.value ?? currency; }
    catch { return currency; }
  };
}

/** Minor als Eingabetext in der Schreibweise der Sprache; ohne Betrag leer. */
export const minorToInput = (minor: number | null, locale: string) => (minor === null ? '' : (minor / 100).toFixed(2).replace('.', locale === 'de' ? ',' : '.'));

/**
 * Kaufpreis-Währung (Plan Preise T4.7a): mit mehreren Kontowährungen eine Auswahl neben dem Betrag, sonst nur das Zeichen.
 * Ein Konto nur mit EUR sieht keine andere Währung.
 */
export function PriceCurrency({ id, currencies, value, onChange, defaultValue, disabled, name = 'purchaseCurrency', label }: {
  id: string; currencies: string[]; value?: string; onChange?: (currency: string) => void; defaultValue?: string; disabled?: boolean; name?: string; label?: string;
}) {
  const t = useTranslations('add');
  const symbol = useCurrencySymbol();
  // Das Zeichen ist die Währung, die gespeichert wird (Gegenlesen PR #51), nicht einfach die erste Kontowährung.
  if (currencies.length <= 1) return <span aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-small text-muted-foreground">{symbol(value ?? defaultValue ?? currencies[0] ?? 'EUR')}</span>;
  return (
    <NativeSelect id={id} name={name} aria-label={label ?? t('priceCurrency')} value={value} defaultValue={defaultValue} disabled={disabled}
      onChange={onChange && (e => onChange(e.target.value))} className="w-24 shrink-0">
      {currencies.map(c => <option key={c} value={c}>{c}</option>)}
    </NativeSelect>
  );
}

/** Betragsfeld mit Kaufpreis-Währung daneben; mit einer Währung steht das Zeichen im Feld. */
export function PriceInput({ currencyId, currencies, currency, onCurrency, defaultCurrency, currencyName, currencyLabel, className, ...input }: {
  currencyId: string; currencies: string[]; currency?: string; onCurrency?: (currency: string) => void; defaultCurrency?: string; /** Feld und Name, wenn es nicht um den Kaufpreis geht. */ currencyName?: string; currencyLabel?: string;
} & ComponentProps<typeof Input>) {
  return (
    <div className={currencies.length > 1 ? 'flex gap-2' : 'relative'}>
      <Input inputMode="decimal" autoComplete="off" className={cn(currencies.length > 1 ? 'min-w-0' : 'pr-8', className)} {...input} />
      <PriceCurrency id={currencyId} currencies={currencies} value={currency} onChange={onCurrency} defaultValue={defaultCurrency} disabled={input.disabled} name={currencyName} label={currencyLabel} />
    </div>
  );
}

/** Menge, Kaufpreis je Stück (0 erlaubt) mit Währung, Kaufdatum und Ordner; Fehler am Feld. */
export function PurchaseFields({ prefix, value, onChange, folders, currencies, failure, disabled }: {
  prefix: string; value: Purchase; onChange: (patch: Partial<Purchase>) => void; folders: { id: string; name: string }[]; currencies: string[];
  failure: { code: string; field?: string } | null; disabled?: boolean;
}) {
  const t = useTranslations('add');
  const tc = useTranslations('common');
  const text = useErrorText();
  const error = (field: string) => (failure?.field === field ? text(failure.code) : undefined);
  const invalid = (field: string, id: string) => (error(field) ? { 'aria-invalid': true, 'aria-describedby': `${id}-error` } : {});
  return (
    <>
      <Field id={`${prefix}-quantity`} label={t('quantity')} error={error('quantity')}>
        <QuantityStepper id={`${prefix}-quantity`} value={value.quantity} onChange={quantity => onChange({ quantity })} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field id={`${prefix}-price`} label={t('price')} hint={tc('optional')} error={error('purchasePrice')}>
          <PriceInput id={`${prefix}-price`} name="purchasePrice" value={value.purchasePrice} disabled={disabled} onChange={e => onChange({ purchasePrice: e.target.value })}
            placeholder={t('pricePlaceholder')} className="tabular-nums" aria-describedby={error('purchasePrice') ? `${prefix}-price-error` : `${prefix}-price-hint`} aria-invalid={!!error('purchasePrice') || undefined}
            currencyId={`${prefix}-currency`} currencies={currencies} currency={value.purchaseCurrency} onCurrency={purchaseCurrency => onChange({ purchaseCurrency })} />
        </Field>
        <Field id={`${prefix}-date`} label={t('date')} error={error('purchaseDate')}>
          <Input id={`${prefix}-date`} name="purchaseDate" type="date" value={value.purchaseDate} disabled={disabled} onChange={e => onChange({ purchaseDate: e.target.value })} {...invalid('purchaseDate', `${prefix}-date`)} />
        </Field>
      </div>
      <Field id={`${prefix}-folder`} label={t('folder')} hint={t('lastValues')} error={error('folderId')}>
        <NativeSelect id={`${prefix}-folder`} name="folderId" value={value.folderId} disabled={disabled} onChange={e => onChange({ folderId: e.target.value })} aria-describedby={`${prefix}-folder-hint`}>
          <option value="">{tc('none')}</option>
          {folders.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
        </NativeSelect>
      </Field>
      <label className="flex items-start gap-2 text-small">
        <CheckInput name="ordered" checked={value.ordered === true} disabled={disabled} onChange={e => onChange({ ordered: e.target.checked })} className="mt-0.5" />
        <span className="grid gap-0.5"><span className="font-normal">{t('ordered')}</span><span className="text-note text-muted-foreground">{t('orderedHint')}</span></span>
      </label>
    </>
  );
}

/** Startwert aus einem gehaltenen Formularstand dieses Kontos (nur im Client); `useHoldDraft` verbraucht ihn nach dem Einhängen. */
export function takeEntryDraft<T extends object>(id: string, scope: string): Partial<T> {
  return (peekDraft(id, scope) ?? {}) as Partial<T>;
}

/** Hält den Formularstand beim Sprachwechsel (`PERSIST_EVENT`); die Rückgabe hält ihn sofort (abgelaufene Sitzung). */
export function useHoldDraft<T extends object>(id: string, state: T) {
  const scope = useFormScope();
  const latest = useRef(state);
  useEffect(() => { latest.current = state; }, [state]);
  const hold = useCallback(() => saveDraft(id, scope, latest.current), [id, scope]);
  // Der Startwert ist übernommen, sobald das Formular steht; erst dann ist der gehaltene Stand verbraucht.
  useEffect(() => { clearForm(id); }, [id]);
  useEffect(() => {
    window.addEventListener(PERSIST_EVENT, hold);
    return () => window.removeEventListener(PERSIST_EVENT, hold);
  }, [hold]);
  return hold;
}

/** Speichern-Knopf: am Handy klebt er über der unteren Menüleiste; ab 768 px und auf niedrigen Bildschirmen steht er im Formular. */
export function StickySubmit({ disabled, label, hint }: { disabled: boolean; label: ReactNode; hint?: ReactNode }) {
  return (
    <div className="sticky bottom-[calc(4.25rem+var(--safe-area-bottom))] z-20 -mx-4 grid gap-1.5 bg-background/95 px-4 py-3 backdrop-blur short:static short:mx-0 short:bg-transparent short:p-0 short:backdrop-blur-none md:static md:mx-0 md:bg-transparent md:p-0 md:backdrop-blur-none">
      <Button type="submit" size="lg" className="w-full" disabled={disabled}>{label}</Button>
      {hint && <p className="text-center text-note text-muted-foreground">{hint}</p>}
    </div>
  );
}

const noSubscribe = () => () => {};
/** true erst im Client: Formulare mit Werten aus localStorage/sessionStorage rendern erst dort (kein Hydrationsfehler). */
export function useIsClient(): boolean {
  return useSyncExternalStore(noSubscribe, () => true, () => false);
}
