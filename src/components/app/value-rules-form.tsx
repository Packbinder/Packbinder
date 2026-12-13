'use client';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { StatusNote } from '@/components/ui/status-note';
import { Switch } from '@/components/ui/switch';
import type { ValueRulesView } from '@/core/pricing/value-rules';
import { useRouter } from '@/i18n/navigation';
import { FormAlert } from './form-alert';
import { Field } from './form-field';
import { Panel } from './settings-panels';
import { useScopedAction, type ScopedAction } from './scoped-action';
import { useActionForm } from './use-action-form';

/**
 * Abschnitt „Bewertung“ (Spec Abschlag §3): Schalter und Prozent des Marktwerts je Zustand und je Sprache im Bestand. Ohne Einstellung gilt
 * die Vorbelegung des Kerns. Vergangene Tagesstände bleiben; darauf weist der Text hin, denn das Diagramm markiert den Tag nicht.
 */
export function ValueRulesForm({ action: scopedAction, rules }: { action: ScopedAction<[data: FormData], object>; rules: ValueRulesView }) {
  const action = useScopedAction(scopedAction);
  const t = useTranslations('settings');
  const router = useRouter();
  const [on, setOn] = useState(rules.on);
  const [saved, setSaved] = useState(false);
  const { formRef, onSubmit, pending, failure } = useActionForm('value-rules', data => { data.set('on', String(on)); setSaved(false); return action(data); }, () => { setSaved(true); router.refresh(); });
  const percent = (name: string, label: string, value: number) => (
    <Field key={name} id={name} label={label}>
      <Input id={name} name={name} type="number" inputMode="numeric" min={0} max={100} step={1} required defaultValue={value} disabled={pending} className="w-24" />
    </Field>
  );
  return (
    <Panel title={t('valueRulesTitle')} description={t('valueRulesLead')}>
      <form ref={formRef} onSubmit={onSubmit} noValidate id="value-rules" className="grid scroll-mt-20 gap-4">
        <FormAlert code={failure?.code} />
        <label htmlFor="value-rules-on" className="flex items-center justify-between gap-3 text-small font-normal">
          {t('valueRulesOn')}
          <Switch id="value-rules-on" checked={on} disabled={pending} onCheckedChange={setOn} />
        </label>
        <fieldset className="grid gap-2">
          <legend className="text-small font-normal">{t('valueRulesConditions')}</legend>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{rules.conditions.map(c => percent(`condition:${c.key}`, c.key, c.percent))}</div>
        </fieldset>
        {rules.languages.length > 0 && (
          <fieldset className="grid gap-2">
            <legend className="text-small font-normal">{t('valueRulesLanguages')}</legend>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{rules.languages.map(l => percent(`language:${l.key}`, l.key.toUpperCase(), l.percent))}</div>
          </fieldset>
        )}
        <p className="text-note text-muted-foreground">{t('valueRulesGraded')}</p>
        <p className="text-note text-muted-foreground">{t('valueRulesJump')}</p>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="secondary" disabled={pending}>{t('valueRulesSave')}</Button>
          {saved && <StatusNote>{t('valueRulesSaved')}</StatusNote>}
        </div>
      </form>
    </Panel>
  );
}
