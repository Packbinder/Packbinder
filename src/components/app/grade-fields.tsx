'use client';
import { useTranslations } from 'next-intl';
import type { ChangeEvent } from 'react';
import { Disclosure } from '@/components/ui/disclosure';
import { Input } from '@/components/ui/input';
import { GRADE_CERT_MAX, GRADE_COMPANIES, GRADE_LABEL_MAX } from '@/core/collection/grading';
import { Field, SelectField } from './form-field';

export type GradeField = 'gradeCompany' | 'gradeLabel' | 'gradeCert';
export type GradeValues = Partial<Record<GradeField, string | null>>;

/**
 * „Gegradet“ an einer Karte (Spec Grading §3), eingeklappt, solange nichts gesetzt ist. Mit `onChange` hält der Aufrufer den Zustand, sonst
 * gehen die Felder mit ihrem Namen im Formular mit. „Nicht gegradet“ heißt roh, auch wenn in Note oder Zertifikat noch etwas steht.
 */
export function GradeFields({ idOf, values, onChange, errorOf, invalid, className }: {
  idOf: (field: GradeField) => string; values?: GradeValues; onChange?: (patch: Partial<Record<GradeField, string>>) => void;
  errorOf?: (field: GradeField) => string | undefined; invalid?: (field: GradeField) => object; className?: string;
}) {
  const t = useTranslations('add');
  const bind = (field: GradeField) => (onChange
    ? { value: values?.[field] ?? '', onChange: (event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => onChange({ [field]: event.target.value }) }
    : { defaultValue: values?.[field] ?? '' });
  const props = (field: GradeField) => ({ id: idOf(field), name: field, ...bind(field), ...invalid?.(field) });
  const failed = (['gradeCompany', 'gradeLabel', 'gradeCert'] as const).some(field => errorOf?.(field));
  return (
    <Disclosure summary={t('gradeTitle')} open={!!values?.gradeCompany || failed} className={className}>
      <div className="mt-2 grid grid-cols-2 gap-3">
        <SelectField {...props('gradeCompany')} label={t('gradeCompany')} error={errorOf?.('gradeCompany')} options={[
          { value: '', label: t('gradeNone') }, ...GRADE_COMPANIES.map(value => ({ value, label: value === 'other' ? t('gradeOther') : value }))]} />
        <Field id={idOf('gradeLabel')} label={t('gradeLabel')} error={errorOf?.('gradeLabel')}>
          <Input {...props('gradeLabel')} maxLength={GRADE_LABEL_MAX} autoComplete="off" />
        </Field>
        <Field id={idOf('gradeCert')} label={t('gradeCert')} error={errorOf?.('gradeCert')} className="col-span-2">
          <Input {...props('gradeCert')} maxLength={GRADE_CERT_MAX} autoComplete="off" />
        </Field>
      </div>
      <p className="mt-2 text-note text-muted-foreground">{t('gradeHint')}</p>
    </Disclosure>
  );
}
