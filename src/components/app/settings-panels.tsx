import { useLocale, useTranslations } from 'next-intl';
import type { ComponentProps, ReactNode } from 'react';
import { Card } from '@/components/ui/card';
import { NativeSelect } from '@/components/ui/native-select';
import { COUNTRIES } from '@/core/auth/countries';
import { routing } from '@/i18n/routing';
import { cn } from '@/lib/utils';
import { useCurrencyLabel } from './currency-label';

export { useCurrencyLabel };

export function Panel({ title, description, children, tone }: { title: ReactNode; description?: ReactNode; children: ReactNode; tone?: 'danger' }) {
  return (
    <Card as="section" className={cn('grid gap-4 p-5 [&_p]:max-w-prose', tone === 'danger' && 'border border-destructive/50')}>
      <div className="grid gap-1">
        <h2 className={cn('text-section font-semibold', tone === 'danger' && 'text-destructive')}>{title}</h2>
        {description && <p className="max-w-prose text-small text-muted-foreground">{description}</p>}
      </div>
      {children}
    </Card>
  );
}

export type CountryOption = { code: string; name: string };

/** Ländernamen und Reihenfolge in einer Sprache; nur auf dem Server rechnen (Node und Browser liefern verschiedene Intl-Namen). */
export function countryOptions(locale: string): CountryOption[] {
  const names = new Intl.DisplayNames([locale], { type: 'region' });
  return COUNTRIES.map(code => ({ code, name: names.of(code) ?? code })).sort((a, b) => a.name.localeCompare(b.name, locale));
}

/** In Client-Formularen `options` vom Server übergeben, sonst entsteht ein Hydrationsfehler. */
export function CountrySelect({ id, defaultValue, emptyLabel, options, ...props }: { id: string; defaultValue: string; emptyLabel?: string; options?: CountryOption[] } & Omit<ComponentProps<'select'>, 'id' | 'defaultValue'>) {
  const locale = useLocale();
  return (
    <NativeSelect id={id} name="country" defaultValue={defaultValue} {...props}>
      {emptyLabel !== undefined && <option value="" disabled>{emptyLabel}</option>}
      {(options ?? countryOptions(locale)).map(o => <option key={o.code} value={o.code}>{o.name}</option>)}
    </NativeSelect>
  );
}

export function LanguageSelect({ id, defaultValue, ...props }: { id: string; defaultValue: string } & Omit<ComponentProps<'select'>, 'id' | 'defaultValue'>) {
  const t = useTranslations('language');
  return <NativeSelect id={id} name="language" defaultValue={defaultValue} {...props}>{routing.locales.map(l => <option key={l} value={l}>{t(l)}</option>)}</NativeSelect>;
}

/**
 * Währungswahl „Sprache und Währung“ (Spec Preise §7.7, §7.7a): nur angebotene Wahlen, Wert `EUR`, `USD` oder `EUR,USD` (Reihenfolge =
 * Hauptwährung zuerst). Namen der Währungen, nie Quellen.
 */
export function CurrencySelect({ id, choices, defaultValue, ...props }: { id: string; choices: string[][]; defaultValue: string } & Omit<ComponentProps<'select'>, 'id' | 'defaultValue'>) {
  const label = useCurrencyLabel();
  return (
    <NativeSelect id={id} name="currencies" defaultValue={defaultValue} {...props}>
      {choices.map(c => <option key={c.join(',')} value={c.join(',')}>{label(c)}</option>)}
    </NativeSelect>
  );
}
