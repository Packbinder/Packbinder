'use client';
import { Mail } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { StatusNote } from '@/components/ui/status-note';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useRouter } from '@/i18n/navigation';
import { useAdminCall } from './admin-call';
import { FormAlert } from './form-alert';
import { useScopedAction, type ScopedAction } from './scoped-action';
import { Field } from './form-field';
import { useActionForm } from './use-action-form';
import { useCurrencyLabel } from './currency-label';
import { EmptyNote } from './states';

type Result = Awaited<ReturnType<ScopedAction<[], object>>>;

export function SwitchRow({ id, label, checked, onChange, note, disabled = false, controlLabel }: { controlLabel?: string; id: string; label: string; checked: boolean; onChange: (value: boolean) => Promise<Result>; note?: ReactNode; disabled?: boolean }) {
  const { run, pending, failure } = useAdminCall();
  const [on, setOn] = useState(checked);
  async function toggle(value: boolean) {
    setOn(value);
    if (!(await run(() => onChange(value)))) setOn(!value);
  }
  return (
    <Card as="li" variant="row" className="grid gap-2 px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={id} className="font-normal">{label}</label>
        <Switch id={id} aria-label={controlLabel} checked={on} disabled={pending || disabled} onCheckedChange={toggle} />
      </div>
      {note}
      <FormAlert code={failure} />
    </Card>
  );
}

/** Spiele ein- und ausschalten; die Liste kommt vom Server, die Action prüft die Rolle. */
export function AdminSwitches({ items, action: scoped, kind }: {
  items: { id: string; name: string; enabled: boolean }[]; action: ScopedAction<[string, boolean], object>; kind: 'game';
}) {
  const t = useTranslations('admin');
  const action = useScopedAction(scoped);
  return (
    <ul className="grid grid-cols-1 gap-2">
      {items.map(item => (
        <SwitchRow key={item.id} id={`${kind}-${item.id}`} checked={item.enabled} onChange={value => action(item.id, value)}
          label={item.name} controlLabel={t('gameToggle', { game: item.name })} />
      ))}
    </ul>
  );
}

export type AdminCurrencyRow = { currency: string; sources: { id: string; name: string; enabled: boolean; defaultEnabled: boolean }[]; games: string[] };

/**
 * Verwaltung „Währungen“ (Spec Preise §7.7a, §7.7b): je Währung ein Schalter (bei einer Quelle trägt er den Namen der Währung), darunter
 * klein Herkunft und Spiele; bei einer Quelle, die per Vorgabe aus ist (TCGCSV), der Hinweis zur Rechtslage. Mehrere Quellen einer Währung
 * bekommen je einen Schalter („Herkunft der Preise“). Nur Währungen eingeschalteter Spiele; Schalten über `setSourceEnabledAction`.
 */
export function AdminCurrencies({ rows, action: scoped }: { rows: AdminCurrencyRow[]; action: ScopedAction<[string, boolean], object> }) {
  const t = useTranslations('admin');
  const label = useCurrencyLabel();
  const action = useScopedAction(scoped);
  if (!rows.length) return <EmptyNote>{t('currenciesEmpty')}</EmptyNote>;
  return (
    <ul className="grid grid-cols-1 gap-2">
      {rows.map(row => {
        const legal = row.sources.some(s => !s.defaultEnabled);
        const note = (
          <div className="grid gap-1 text-note text-muted-foreground">
            {row.sources.map(s => <span key={s.id}>{t('currencyOrigin', { source: s.name, games: row.games.join(', ') })}</span>)}
            {legal && <span className="text-foreground">{t('currencyLegal')}</span>}
          </div>
        );
        if (row.sources.length === 1) {
          const [source] = row.sources;
          return <SwitchRow key={row.currency} id={`currency-${row.currency}`} label={label([row.currency])} checked={source.enabled} onChange={value => action(source.id, value)} note={note} />;
        }
        return (
          <Card as="li" variant="row" key={row.currency} className="grid gap-2 px-4 py-3">
            <span className="font-normal">{label([row.currency])}</span>
            {note}
            <ul className="grid gap-2">
              {row.sources.map(s => <SwitchRow key={s.id} id={`currency-${row.currency}-${s.id}`} label={t('sourceToggle', { source: s.name })} checked={s.enabled} onChange={value => action(s.id, value)} />)}
            </ul>
          </Card>
        );
      })}
    </ul>
  );
}

export function RegistrationSwitch({ open, mailReady, action: scoped }: { open: boolean; mailReady: boolean; action: ScopedAction<[boolean], object> }) {
  const t = useTranslations('admin');
  const action = useScopedAction(scoped);
  return <ul className="grid grid-cols-1 gap-2"><SwitchRow id="registration" label={t('registration')} checked={open} onChange={action} disabled={!mailReady} note={!mailReady && <p>{t('registrationMailRequired')}</p>} /></ul>;
}

/** Formular der Verwaltung auf einer Karte: speichert über eine Action, meldet „Gespeichert“ neben dem Knopf; `children` bekommt den Fehlercode. */
function SettingsForm({ id, action: scoped, children }: { id: string; action: ScopedAction<[FormData], object>; children: (failure: string | undefined) => ReactNode }) {
  const t = useTranslations('settings');
  const tc = useTranslations('common');
  const action = useScopedAction(scoped);
  const router = useRouter();
  const [saved, setSaved] = useState(false);
  const { formRef, onSubmit, pending, failure } = useActionForm(id, action, () => { setSaved(true); router.refresh(); });
  return (
    <Card as="form" ref={formRef} onSubmit={onSubmit} onChange={() => setSaved(false)} className="grid gap-4 p-5" noValidate>
      <FormAlert code={failure?.code} />
      {children(failure?.code)}
      <div className="flex flex-wrap items-center gap-3"><Button type="submit" disabled={pending}>{tc('save')}</Button>{saved && <StatusNote>{t('saved')}</StatusNote>}</div>
    </Card>
  );
}

/** Werte der Bestätigungsregel (Spec §6): Mindestalter des Kontos in Tagen und Mindestzahl eigener Posten. */
export function ConfirmationRuleForm({ minAgeDays, minEntries, action }: { minAgeDays: number; minEntries: number; action: ScopedAction<[FormData], object> }) {
  const t = useTranslations('admin');
  return (
    <SettingsForm id="admin-rule" action={action}>{() => (
      <div className="grid gap-4">
        <Field id="rule-age" label={t('ruleAge')} hint={t('ruleAgeHint')}>
          <Input id="rule-age" name="minAgeDays" type="number" inputMode="numeric" min={0} max={100000} required defaultValue={minAgeDays} />
        </Field>
        <Field id="rule-entries" label={t('ruleEntries')} hint={t('ruleEntriesHint')}>
          <Input id="rule-entries" name="minEntries" type="number" inputMode="numeric" min={0} max={100000} required defaultValue={minEntries} />
        </Field>
      </div>
    )}</SettingsForm>
  );
}

/** Schwelle der Ausreißerprüfung (Spec Preise §5): Abweichung vom 30-Tage-Durchschnitt, ab der ein Preis gehalten wird. */
export function OutlierThresholdForm({ threshold, action }: { threshold: number; action: ScopedAction<[FormData], object> }) {
  const t = useTranslations('admin');
  const format = useFormatter();
  return (
    <SettingsForm id="admin-outlier" action={action}>{() => (
      <Field id="outlier-threshold" label={t('outlierThreshold')} hint={t('outlierThresholdHint')}>
        <Input id="outlier-threshold" name="threshold" inputMode="decimal" required className="sm:w-40" defaultValue={format.number(threshold, { maximumFractionDigits: 2 })} />
      </Field>
    )}</SettingsForm>
  );
}

/** Mail-Zugang (Spec §3 „Bring your own key“, Spec SMTP §2.3): welcher Mailweg gilt, bei SMTP mit Server; die Testmail geht an das eigene Konto. */
export function MailPanel({ status, email, action: scoped }: { status: { transport: 'resend' | 'smtp' | null; server: string | null }; email: string; action: ScopedAction<[], object> }) {
  const t = useTranslations('admin');
  const action = useScopedAction(scoped);
  const { run, pending, failure } = useAdminCall();
  const [sent, setSent] = useState(false);
  const configured = status.transport !== null;
  return (
    <Card className="grid gap-3 p-5">
      <p className="flex flex-wrap items-center gap-2 text-small">
        <Mail aria-hidden className="size-4 text-muted-foreground" />{t('mailTransport')}
        <Badge variant={configured ? 'secondary' : 'muted'}>
          {status.transport === 'smtp' ? t('mailSmtp', { server: status.server ?? '' }) : status.transport === 'resend' ? t('mailResend') : t('mailNone')}
        </Badge>
      </p>
      <p className="text-small text-muted-foreground">{status.transport === 'smtp' ? t('mailSmtpHint') : status.transport === 'resend' ? t('mailHint') : t('mailUnsetHint')}</p>
      {configured && (
        <Button variant="secondary" className="w-full sm:w-fit" disabled={pending} onClick={() => { setSent(false); void run(action, () => setSent(true)); }}>
          {t('mailTest')}
        </Button>
      )}
      {sent && <StatusNote className="text-card-foreground">{t('mailSent', { email })}</StatusNote>}
      <FormAlert code={failure} />
    </Card>
  );
}

const LEGAL_FIELDS = [['imprintDe', 'imprint', 'de'], ['imprintEn', 'imprint', 'en'], ['privacyDe', 'privacy', 'de'], ['privacyEn', 'privacy', 'en']] as const;

/** Impressum und Datenschutz als reiner Text, je Sprache ein Feld; Zeilenumbrüche bleiben erhalten. */
export function LegalTextsForm({ texts, action }: { texts: { imprint: { de: string; en: string }; privacy: { de: string; en: string } }; action: ScopedAction<[FormData], object> }) {
  const t = useTranslations('admin');
  return (
    <SettingsForm id="admin-legal" action={action}>{failure => (
      <>
        <div className="grid gap-4 md:grid-cols-2">
          {LEGAL_FIELDS.map(([name, kind, lang]) => (
            <Field key={name} id={`legal-${name}`} label={t(kind === 'imprint' ? 'legalImprint' : 'legalPrivacy', { language: t(lang === 'de' ? 'languageDe' : 'languageEn') })}>
              <Textarea id={`legal-${name}`} name={name} rows={6} maxLength={20000} defaultValue={texts[kind][lang]} aria-invalid={failure === 'INVALID_TEXT' || undefined}
                aria-describedby="legal-hint" />
            </Field>
          ))}
        </div>
        <p id="legal-hint" className="text-note text-muted-foreground">{t('legalHint')}</p>
      </>
    )}</SettingsForm>
  );
}

export function RegistrationLimitForm({ limit, action }: { limit: number | null; action: ScopedAction<[FormData], object> }) {
  const t = useTranslations('admin');
  return <SettingsForm id="admin-registration-limit" action={action}>{() => (
    <Field id="registration-limit" label={t('registrationLimit')} hint={t('registrationLimitHint')}>
      <Input id="registration-limit" name="limit" type="number" inputMode="numeric" min={1} max={100000} defaultValue={limit ?? ''} />
    </Field>
  )}</SettingsForm>;
}
