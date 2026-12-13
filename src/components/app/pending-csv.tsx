'use client';
import { Download } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useId, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Disclosure } from '@/components/ui/disclosure';
import { NativeSelect } from '@/components/ui/native-select';
import { Notice } from '@/components/ui/notice';
import { CheckInput } from '@/components/ui/radio';
import { StatusNote } from '@/components/ui/status-note';
import type { CsvImportResult } from '@/core/exchange/csv-import';
import { useRouter } from '@/i18n/navigation';
import { FileInput } from './file-input';
import { FormAlert, useErrorText } from './form-alert';
import { Field } from './form-field';
import { useFormScope } from './form-scope';
import { uploadPendingCsv } from './pending-csv-upload';

const FIELD_KEYS = ['name', 'quantity', 'kind', 'game', 'set', 'number', 'variant', 'language', 'condition', 'price', 'minor', 'currency', 'date', 'note', 'status', 'statusAt', 'grading', 'columns'] as const;
type FieldKey = (typeof FIELD_KEYS)[number];

/**
 * Ergebnis der Vorschau (Spec CSV §1): Anzahlen, je Fehler Zeile und Feld, ignorierte Spalten und übersprungene Zeilen; bei einer Datei aus
 * einer anderen App das erkannte Format, ausgelassene Zeilen und die Hinweise an den Zeilen (Spec Fremd-Import §2).
 */
export function CsvPreview({ result }: { result: CsvImportResult }) {
  const t = useTranslations('pending');
  const errorText = useErrorText();
  const { counts } = result;
  return (
    <div className="grid gap-2 text-small">
      {result.profile && <p className="font-normal">{t('csvProfile', { profile: t(`csvProfiles.${result.profile}`) })}</p>}
      <ul className="grid gap-0.5">
        <li className="font-normal">{t('csvNew', { count: counts.new })}</li>
        {counts.likelyDuplicate > 0 && <li>{t('csvLikely', { count: counts.likelyDuplicate })}</li>}
        {counts.matched > 0 && <li>{t('csvMatched', { count: counts.matched })}</li>}
        {counts.alreadyImported > 0 && <li>{t('csvAlready', { count: counts.alreadyImported })}</li>}
        {counts.skippedStatus > 0 && <li>{t('csvSkipped', { count: counts.skippedStatus })}</li>}
        {result.skippedRows > 0 && <li>{t('csvSkippedRows', { count: result.skippedRows })}</li>}
        {result.hints.price > 0 && <li>{t('csvHintPrice', { count: result.hints.price })}</li>}
        {result.hints.proxy > 0 && <li>{t('csvHintProxy', { count: result.hints.proxy })}</li>}
        {result.hints.variant > 0 && <li>{t('csvHintVariant', { count: result.hints.variant })}</li>}
        {counts.errors > 0 && <li>{t('csvErrors', { count: counts.errors })}</li>}
      </ul>
      {result.errors.length > 0 && (
        <ul className="grid max-h-48 gap-0.5 overflow-y-auto text-note text-muted-foreground" tabIndex={0} aria-label={t('csvErrorList')}>
          {result.errors.map(e => (
            <li key={`${e.line}-${e.field}`}>{t('csvErrorLine', { line: e.line, field: FIELD_KEYS.includes(e.field as FieldKey) ? t(`csvField.${e.field as FieldKey}`) : e.field })} {errorText(e.code)}</li>
          ))}
        </ul>
      )}
      {result.ignoredColumns.length > 0 && <p className="text-note text-muted-foreground">{t('csvIgnored', { columns: result.ignoredColumns.join(', ') })}</p>}
      {result.saleColumns.length > 0 && <p className="text-note text-muted-foreground">{t('csvSaleColumns', { columns: result.saleColumns.join(', ') })}</p>}
    </div>
  );
}

/**
 * „Datei importieren“ in „Zu klären“ (Spec CSV §1): erst die Vorschau ohne Änderung, dann „Übernehmen“. Der Browser schickt die Datei dafür
 * erneut; eine andere Datei oder ein anderes Spiel verwirft die Vorschau. Kommen schon importierte Zeilen vor, gibt es „Als neuen Vorgang“.
 */
export function PendingCsvImport({ games }: { games: { id: string; name: string }[] }) {
  const t = useTranslations('pending');
  const router = useRouter();
  const scope = useFormScope();
  const id = useId();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [preview, setPreview] = useState<CsvImportResult | null>(null);
  const [asNew, setAsNew] = useState(false);
  const [done, setDone] = useState<number | null>(null);
  const [round, setRound] = useState(0);
  const [form, setForm] = useState<HTMLFormElement | null>(null);

  const reset = () => { setPreview(null); setAsNew(false); setFailure(null); };
  async function send(mode: 'preview' | 'import', nextNew: boolean) {
    const file = form?.querySelector<HTMLInputElement>('input[type="file"]')?.files?.[0];
    setFailure(null); setDone(null);
    if (!file) { setFailure('CSV_NO_FILE'); return; }
    const game = String(new FormData(form!).get('game') ?? '');
    setPending(true);
    const result = await uploadPendingCsv(file, scope, { mode, game: game || undefined, asNew: nextNew });
    setPending(false);
    if (!result.ok) { setFailure(result.code); setPreview(null); return; }
    if (mode === 'preview') { setPreview(result.data); return; }
    setDone(result.data.counts.new); reset(); setRound(r => r + 1); router.refresh();
  }
  function onPreview(event: FormEvent<HTMLFormElement>) { event.preventDefault(); void send('preview', asNew); }
  return (
    <Disclosure summary={t('csvTitle')} className="mb-4">
      <form key={round} ref={setForm} onSubmit={onPreview} onChange={reset} noValidate className="grid gap-3 pt-3">
        <p className="text-small text-muted-foreground">{t('csvLead')}</p>
        <Field id={`${id}-file`} label={t('csvFile')} hint={t('csvFileHint')}>
          <FileInput id={`${id}-file`} accept="text/csv,.csv" describedBy={`${id}-file-hint`} chooseLabel={t('csvChoose')} emptyLabel={t('csvNone')} />
        </Field>
        <Field id={`${id}-game`} label={t('csvGame')} hint={t('csvGameHint')}>
          <NativeSelect id={`${id}-game`} name="game" defaultValue="" aria-describedby={`${id}-game-hint`}>
            <option value="">{t('csvGameFromFile')}</option>
            {games.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
          </NativeSelect>
        </Field>
        <FormAlert code={failure} />
        {preview && <Notice tone="secondary" className="py-2"><CsvPreview result={preview} /></Notice>}
        {preview && (preview.counts.alreadyImported > 0 || asNew) && (
          <label className="flex items-start gap-2 text-small">
            <CheckInput checked={asNew} disabled={pending} className="mt-0.5" onClick={event => event.stopPropagation()}
              onChange={event => { event.stopPropagation(); const next = event.target.checked; setAsNew(next); void send('preview', next); }} />
            <span className="grid gap-0.5"><span className="font-normal">{t('csvAsNew')}</span><span className="text-note text-muted-foreground">{t('csvAsNewHint')}</span></span>
          </label>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="secondary" disabled={pending}>{t('csvPreview')}</Button>
          {preview && <Button type="button" disabled={pending || preview.counts.new === 0} onClick={() => void send('import', asNew)}>{t('csvTake', { count: preview.counts.new })}</Button>}
          {/* Herunterladen wie der Export in den Einstellungen: ein Link auf die Route, kein Client-Code. */}
          <a href="/api/pending/template.csv" download className="inline-flex items-center gap-1.5 text-small underline underline-offset-4 outline-none pointer-coarse:hit-area hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring"><Download aria-hidden className="size-4" />{t('csvExample')}</a>
        </div>
        {done !== null && <StatusNote>{t('csvDone', { count: done })}</StatusNote>}
      </form>
    </Disclosure>
  );
}
