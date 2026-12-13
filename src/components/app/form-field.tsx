import type { ComponentProps, ReactNode } from 'react';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { RadioPill } from '@/components/ui/radio';
import { cn } from '@/lib/utils';

export function Field({ id, label, hint, error, children, className }: { id: string; label: ReactNode; hint?: ReactNode; error?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn('grid min-w-0 content-start gap-1.5', className)}>
      {/* Die ID erlaubt Feldern ohne eigene Beschriftung (`SearchSelect`), Beschriftung und Wert gemeinsam zu nennen. */}
      <Label id={`${id}-label`} htmlFor={id}>{label}</Label>
      {children}
      {hint && !error && <p id={`${id}-hint`} className="text-note text-muted-foreground">{hint}</p>}
      {error && <p id={`${id}-error`} className="bg-background text-small font-normal text-destructive">{error}</p>}
    </div>
  );
}

export type SelectOption = { value: string; label: string };

/** Auswahlfeld mit Beschriftung; `className` gilt dem Feld, alle übrigen Angaben der Auswahl. */
export function SelectField({ id, label, hint, error, options, className, ...select }: { id: string; label: ReactNode; hint?: ReactNode; error?: ReactNode; options: SelectOption[] } & Omit<ComponentProps<'select'>, 'id' | 'children'>) {
  return (
    <Field id={id} label={label} hint={hint} error={error} className={className}>
      <NativeSelect id={id} {...select}>{options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</NativeSelect>
    </Field>
  );
}

/** Auswahl als Knopfreihe (Radio-Gruppe), für wenige Werte wie Variante oder Zustand. */
export function ChoiceGroup({ name, legend, options, value, onChange }: { name: string; legend: ReactNode; options: SelectOption[]; value: string; onChange: (v: string) => void }) {
  return (
    <fieldset className="grid gap-1.5">
      <legend className="mb-1.5 text-small font-normal">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map(o => <RadioPill key={o.value} name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)}>{o.label}</RadioPill>)}
      </div>
    </fieldset>
  );
}
