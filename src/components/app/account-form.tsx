'use client';
import { useLocale, useTranslations } from 'next-intl';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { usePathname, useRouter } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { Button } from '@/components/ui/button';
import { StatusNote } from '@/components/ui/status-note';
import { FormAlert, useFieldError } from './form-alert';
import { PERSIST_EVENT } from './form-state';
import { Field } from './form-field';
import { CountrySelect, CurrencySelect, LanguageSelect, Panel, type CountryOption } from './settings-panels';
import { useScopedAction, type ScopedAction } from './scoped-action';
import { useActionForm } from './use-action-form';

/**
 * Land, Sprache und Währung des Kontos (Spec §8.5, Spec Preise §7.7 „Sprache und Währung“; nur angebotene Währungen). Die Sprache gilt für Mails, die Startadresse `/` und, seit es keinen Umschalter im
 * Kopf mehr gibt (Entscheid Oliver 23.10.2026), für die Oberfläche: Speichern einer anderen Sprache führt auf diese Seite in
 * der neuen Sprache; offene Formulare halten ihren Inhalt wie beim früheren Umschalter (`PERSIST_EVENT`).
 */
export function AccountForm({ action: scoped, country, language, countries, currencies, currencyChoices }: { action: ScopedAction<[FormData], object>; country: string; language: string; countries: CountryOption[]; currencies: string[]; currencyChoices: string[][] }) {
  const action = useScopedAction(scoped);
  const t = useTranslations('settings');
  const tc = useTranslations('common');
  const [saved, setSaved] = useState(false);
  const locale = useLocale(); const pathname = usePathname(); const params = useParams(); const router = useRouter();
  const { formRef, onSubmit, pending, failure } = useActionForm('account-profile', action, (_data, form) => {
    setSaved(true);
    const next = new FormData(form).get('language');
    if (next === locale || !routing.locales.includes(next as 'de')) return;
    window.dispatchEvent(new Event(PERSIST_EVENT));
    const href = { pathname, params, query: Object.fromEntries(new URLSearchParams(window.location.search)) } as unknown as Parameters<typeof router.replace>[0];
    router.replace(href, { locale: next as 'de' | 'en' });
  });
  const fieldError = useFieldError(failure);
  return (
    <Panel title={t('languageCurrency')}>
      <form ref={formRef} onSubmit={onSubmit} onChange={() => setSaved(false)} className="grid gap-4" noValidate>
        <FormAlert code={failure && !failure.field ? failure.code : null} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="country" label={t('country')} hint={t('countryHint')} error={fieldError('country')}><CountrySelect id="country" defaultValue={country} options={countries} aria-invalid={!!fieldError('country') || undefined} /></Field>
          <Field id="account-language" label={t('language')} hint={t('languageHint')} error={fieldError('language')}><LanguageSelect id="account-language" defaultValue={language} /></Field>
          <Field id="account-currency" label={t('currency')} hint={t('currencyHint')}><CurrencySelect id="account-currency" choices={currencyChoices} defaultValue={currencies.join(',')} /></Field>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={pending}>{tc('save')}</Button>
          {saved && <StatusNote>{t('saved')}</StatusNote>}
        </div>
      </form>
    </Panel>
  );
}
