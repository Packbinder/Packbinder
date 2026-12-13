'use client';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { StatusNote } from '@/components/ui/status-note';
import { Switch } from '@/components/ui/switch';
import { useRouter } from '@/i18n/navigation';
import { FormAlert } from './form-alert';
import { Panel } from './settings-panels';
import { useScopedAction, type ScopedAction } from './scoped-action';
import { useActionForm } from './use-action-form';

/** Abschnitt „Monatsbericht per Mail“ (Spec Monatsbericht §2.1): ein Schalter; ohne Mailweg der Instanz deaktiviert, mit Grund. */
export function MonthlyReportForm({ action: scopedAction, on: initial, mail }: { action: ScopedAction<[data: FormData], object>; on: boolean; mail: boolean }) {
  const action = useScopedAction(scopedAction);
  const t = useTranslations('settings');
  const router = useRouter();
  const [on, setOn] = useState(initial);
  const [saved, setSaved] = useState(false);
  const { formRef, onSubmit, pending, failure } = useActionForm('monthly-report', data => { data.set('on', String(on)); setSaved(false); return action(data); }, () => { setSaved(true); router.refresh(); });
  return (
    <Panel title={t('monthlyReportTitle')} description={t('monthlyReportLead')}>
      <form ref={formRef} onSubmit={onSubmit} noValidate id="monthly-report" className="grid scroll-mt-20 gap-4">
        <FormAlert code={failure ? failure.code : null} />
        <label htmlFor="monthly-report-on" className="flex items-center justify-between gap-3 text-small font-normal">
          {t('monthlyReportOn')}
          <Switch id="monthly-report-on" checked={on} disabled={pending || (!mail && !on)} onCheckedChange={setOn} aria-describedby={mail ? undefined : 'monthly-report-no-mail'} />
        </label>
        {!mail && <p id="monthly-report-no-mail" className="text-note text-muted-foreground">{t('monthlyReportNoMail')}</p>}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="secondary" disabled={pending || (!mail && !initial)}>{t('monthlyReportSave')}</Button>
          {saved && <StatusNote>{t('monthlyReportSaved')}</StatusNote>}
        </div>
      </form>
    </Panel>
  );
}
