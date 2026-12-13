'use client';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { StatusNote } from '@/components/ui/status-note';
import { Switch } from '@/components/ui/switch';
import type { PriceAlertSettings } from '@/core/pricing/alerts';
import { useRouter } from '@/i18n/navigation';
import { minorToInput } from './entry-save';
import { FormAlert, useFieldErrors } from './form-alert';
import { Field } from './form-field';
import { Panel } from './settings-panels';
import { useScopedAction, type ScopedAction } from './scoped-action';
import { TextLink } from './text-link';
import { useActionForm } from './use-action-form';

/** Abschnitt „Preis-Hinweise“ (Spec Preis-Hinweise §1): Schalter, Schwelle in Prozent und Mindestbewegung je Stück; der Zeitraum ist fest. */
export function PriceAlertsForm({ action: scopedAction, settings }: { action: ScopedAction<[data: FormData], object>; settings: PriceAlertSettings }) {
  const action = useScopedAction(scopedAction);
  const t = useTranslations('settings');
  const locale = useLocale();
  const router = useRouter();
  const [on, setOn] = useState(settings.on);
  const [saved, setSaved] = useState(false);
  const { formRef, onSubmit, pending, failure } = useActionForm('price-alerts', data => { data.set('on', String(on)); setSaved(false); return action(data); }, () => { setSaved(true); router.refresh(); });
  const id = (name: string) => `price-alerts-${name}`;
  const { error, invalid } = useFieldErrors(failure, id);
  return (
    <Panel title={t('priceAlertsTitle')} description={t('priceAlertsLead')}>
      <form ref={formRef} onSubmit={onSubmit} noValidate id="price-alerts" className="grid scroll-mt-20 gap-4">
        <FormAlert code={failure && !failure.field ? failure.code : null} />
        <label htmlFor={id('on')} className="flex items-center justify-between gap-3 text-small font-normal">
          {t('priceAlertsOn')}
          <Switch id={id('on')} checked={on} disabled={pending} onCheckedChange={setOn} />
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id={id('percent')} label={t('priceAlertsPercent')} hint={t('priceAlertsPercentHint')} error={error('percent')}>
            <Input id={id('percent')} name="percent" type="number" inputMode="numeric" min={5} max={500} step={1} required defaultValue={settings.percent} disabled={pending} {...invalid('percent')} />
          </Field>
          <Field id={id('minMovement')} label={t('priceAlertsMin')} hint={t('priceAlertsMinHint')} error={error('minMovement')}>
            <Input id={id('minMovement')} name="minMovement" inputMode="decimal" autoComplete="off" required defaultValue={minorToInput(settings.minMinor, locale)} disabled={pending} {...invalid('minMovement')} />
          </Field>
        </div>
        <p className="text-note text-muted-foreground">{t('priceAlertsBoth')}</p>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="secondary" disabled={pending}>{t('priceAlertsSave')}</Button>
          {saved && <StatusNote>{t('priceAlertsSaved')}</StatusNote>}
          <TextLink href="/collection/alerts" className="text-small">{t('priceAlertsPage')}</TextLink>
        </div>
      </form>
    </Panel>
  );
}
