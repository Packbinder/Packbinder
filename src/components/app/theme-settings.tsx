'use client';
import { AlertTriangle, Download, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState, type CSSProperties, type FormEvent } from 'react';
import { Notice } from '@/components/ui/notice';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { RadioCard, RadioPill } from '@/components/ui/radio';
import { StatusNote } from '@/components/ui/status-note';
import { COLOR_TOKENS, THEME_MODES, contrastFailures, customColorsTheme, type ColorToken, type ContrastFailure, type Theme, type ThemeMode } from '@/core/themes/format';
import { useRouter } from '@/i18n/navigation';
import { useAdminCall } from './admin-call';
import { FileInput } from './file-input';
import { takeEntryDraft, useHoldDraft, useIsClient } from './entry-save';
import { FormAlert } from './form-alert';
import { clearForm } from './form-state';
import { useFormScope } from './form-scope';
import { Field, SelectField } from './form-field';
import { reloadAfterAccountChange, useScopedAction, type ScopedAction } from './scoped-action';
import { ThemePreview, type ThemePreviewColors } from './theme-preview';
import { uploadThemeFile } from './theme-upload';

// Aussehen (Plan M5d, Spec §4.3, §8.5). Alle Farben hier sind vom Server geprüft (parseTheme) oder laufen vor der Vorschau
// durch dieselbe Prüfung; Namen von Themes erscheinen nur als Text.

export type ViewMode = 'light' | 'dark' | 'system';
export type ThemeChoice = { id: string; name: string; kind: 'shipped' | 'file' | 'custom'; isDefault: boolean; preview: ThemePreviewColors; lowContrast: boolean };
export type BaseTheme = { id: string; name: string; theme: Theme };
type Modes = Record<ThemeMode, Record<ColorToken, string>>;

/** Farben, die „Eigene Farben“ anbietet; die übrigen kommen aus dem Ausgangs-Theme. */
const EDITABLE: readonly ColorToken[] = ['background', 'foreground', 'card', 'card-foreground', 'primary', 'primary-foreground', 'secondary',
  'secondary-foreground', 'muted', 'muted-foreground', 'accent', 'accent-foreground', 'destructive', 'destructive-foreground', 'border', 'ring'];

export function ContrastList({ failures }: { failures: ContrastFailure[] }) {
  const t = useTranslations('themes');
  const ts = useTranslations('settings');
  if (!failures.length) return null;
  return (
    <Notice as="div" tone="secondary" role="status" className="grid gap-1.5">
      <p className="flex items-start gap-2 font-normal"><AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />{t('contrastWarning')}</p>
      <ul className="grid gap-0.5 pl-6 text-secondary-foreground">
        {failures.map(f => (
          <li key={`${f.mode}-${f.foreground}-${f.background}`}>
            {t('contrastPair', { foreground: t(`tokens.${f.foreground}`), background: t(`tokens.${f.background}`), mode: ts(f.mode === 'light' ? 'modeLight' : 'modeDark'), ratio: f.ratio.toFixed(2), min: f.min.toFixed(1) })}
          </li>
        ))}
      </ul>
    </Notice>
  );
}

/** Theme und Modus wählen. Gespeichert wird erst mit dem Knopf; danach rendert der Server die Seite im neuen Aussehen. */
export function AppearanceForm({ choices, selected, mode, fellBack = false, action: scoped }: {
  choices: ThemeChoice[]; selected: string; mode: ViewMode; fellBack?: boolean; action: ScopedAction<[string | null, ViewMode], object>;
}) {
  const t = useTranslations('themes');
  const ts = useTranslations('settings');
  const action = useScopedAction(scoped);
  const { run, pending, failure } = useAdminCall();
  const [chosen, setTheme] = useState(selected);
  const [view, setView] = useState<ViewMode>(mode);
  const [saved, setSaved] = useState(false);
  // Fällt die gewählte ID weg (gelöscht, ausgeschaltet, gesperrt), gilt die Wahl des Servers, also der Standard
  // (Nachbesserung PR #41); der Rückfall steht als Hinweis da.
  const missing = !choices.some(c => c.id === chosen);
  const theme = missing ? selected : chosen;
  const modes = [['light', ts('modeLight')], ['dark', ts('modeDark')], ['system', ts('modeSystem')]] as const;
  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setSaved(await run(() => action(theme, view)));
  }
  return (
    <form onSubmit={onSubmit} onChange={() => setSaved(false)} className="grid gap-4" noValidate>
      <FormAlert code={failure} />
      {(missing || fellBack) && <p role="status" className="text-small text-muted-foreground">{t('fallbackNote')}</p>}
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-small font-normal">{t('choose')}</legend>
        <div className="grid auto-rows-fr gap-2 sm:grid-cols-2">
          {choices.map(c => (
            <RadioCard key={c.id} name="theme" value={c.id} checked={theme === c.id} onChange={() => setTheme(c.id)} className="flex h-full min-h-24 w-full items-center justify-between gap-3">
              <span className="grid min-w-0 gap-1">
                <span className="break-words font-normal">{c.name}</span>
                <span className="flex flex-wrap gap-1">
                  {c.isDefault && <Badge variant="secondary">{t('defaultBadge')}</Badge>}
                  {c.kind === 'file' && <Badge variant="outline">{t('fileBadge')}</Badge>}
                  {c.kind === 'custom' && <Badge variant="outline">{t('customName')}</Badge>}
                  {c.lowContrast && <Badge variant="outline">{t('lowContrast')}</Badge>}
                </span>
              </span>
              <ThemePreview colors={c.preview} />
            </RadioCard>
          ))}
        </div>
      </fieldset>
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-small font-normal">{ts('mode')}</legend>
        <div className="flex flex-wrap gap-2">
          {modes.map(([value, label]) => (
            <RadioPill key={value} name="mode" value={value} checked={view === value} onChange={() => setView(value)}>{label}</RadioPill>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending}>{t('save')}</Button>
        {saved && <StatusNote>{t('saved')}</StatusNote>}
      </div>
    </form>
  );
}

/** Eigene Themes: herunterladen, löschen (mit Rückfrage) und eine Datei hochladen. */
export function OwnThemes({ themes, max, allowCustom, remove: scoped }: {
  themes: { id: string; name: string; lowContrast: boolean }[]; max: number; allowCustom: boolean; remove: ScopedAction<[string], object>;
}) {
  const t = useTranslations('themes');
  const remove = useScopedAction(scoped);
  const { run, pending, failure } = useAdminCall();
  const [confirming, setConfirming] = useState<string | null>(null);
  return (
    <div className="grid gap-3">
      <p className="text-small text-muted-foreground">{t('ownLead', { max })}</p>
      <FormAlert code={failure} />
      {themes.length === 0 ? <p className="text-small text-muted-foreground">{t('ownEmpty')}</p> : (
        <ul className="grid gap-2">
          {themes.map(th => (
            <Card as="li" variant="row" key={th.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <span className="flex min-w-0 items-center gap-2">
                <span className="break-words font-normal">{th.name}</span>
                {th.lowContrast && <Badge variant="outline">{t('lowContrast')}</Badge>}
              </span>
              {confirming === th.id ? (
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-small">{t('deleteConfirm', { name: th.name })}</span>
                  <Button type="button" size="sm" variant="destructive" disabled={pending} onClick={() => run(() => remove(th.id), () => setConfirming(null))}>{t('deleteYes')}</Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => setConfirming(null)}>{t('cancel')}</Button>
                </span>
              ) : (
                <span className="flex gap-2">
                  <a href={`/api/themes/${encodeURIComponent(th.id)}`} download className={buttonVariants({ variant: 'outline', size: 'sm' })}>
                    <Download aria-hidden /><span className="sr-only">{t('download', { name: th.name })}</span>
                  </a>
                  <Button type="button" size="sm" variant="outline" onClick={() => setConfirming(th.id)}>
                    <Trash2 aria-hidden /><span className="sr-only">{t('delete', { name: th.name })}</span>
                  </Button>
                </span>
              )}
            </Card>
          ))}
        </ul>
      )}
      {allowCustom ? <ThemeUploadForm /> : <p role="status" className="text-small text-muted-foreground">{t('locked')}</p>}
    </div>
  );
}

function ThemeUploadForm() {
  const t = useTranslations('themes');
  const scope = useFormScope();
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [round, setRound] = useState(0);
  const [failure, setFailure] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<ContrastFailure[] | null>(null);
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const file = form.querySelector<HTMLInputElement>('input[type="file"]')?.files?.[0];
    setFailure(null); setWarnings(null);
    if (!file) return;
    setPending(true);
    const result = await uploadThemeFile(file, scope);
    setPending(false);
    if (result.ok) { setRound(r => r + 1); setWarnings(result.data.warnings); router.refresh(); return; }
    if (result.code === 'ACCOUNT_CHANGED') { reloadAfterAccountChange(); return; }
    if (result.code === 'UNAUTHORIZED') {
      router.replace({ pathname: '/sign-in', query: { next: window.location.pathname + window.location.search, expired: '1' } });
      return;
    }
    setFailure(result.code);
    requestAnimationFrame(() => form.querySelector<HTMLElement>('[role="alert"]')?.focus());
  }
  return (
    <form onSubmit={onSubmit} onChange={() => { setFailure(null); setWarnings(null); }} className="grid gap-3 border-t border-border/40 pt-4" noValidate>
      <FormAlert code={failure} />
      <Field id="theme-file" label={t('upload')} hint={t('uploadHint')}>
        <FileInput key={round} id="theme-file" accept="application/json,.json" describedBy="theme-file-hint" chooseLabel={t('uploadChoose')} emptyLabel={t('uploadNone')} />
      </Field>
      <div><Button type="submit" variant="secondary" disabled={pending}>{t('uploadButton')}</Button></div>
      {warnings && <StatusNote>{t('uploaded')}</StatusNote>}
      {warnings && <ContrastList failures={warnings} />}
    </form>
  );
}

const previewStyle = (theme: Theme, mode: ThemeMode): CSSProperties =>
  Object.fromEntries(COLOR_TOKENS.map(token => [`--${token}`, theme.modes[mode][token]])) as CSSProperties;

type CustomColorsProps = {
  /** Gibt es „Eigene Farben“ gerade (Server)? Nach dem Löschen bleibt keine Meldung „gespeichert, oben wählen“ stehen. */
  hasCustom: boolean;
  bases: BaseTheme[]; initial: { base: string; modes: Modes }; action: ScopedAction<[{ base: string; colors: Modes }], { id: string; warnings: ContrastFailure[] }>;
};
const CUSTOM_DRAFT = 'theme-custom';

/** Ein gehaltener Entwurf (Sprachwechsel) gilt nur, wenn er dieselbe Prüfung besteht wie die Vorschau. */
export function customDraft(draft: Partial<{ base: unknown; modes: unknown; editing: unknown }>, bases: BaseTheme[]): { base: string; modes: Modes; editing: ThemeMode } | null {
  const base = bases.find(b => b.id === draft.base);
  if (!base || !draft.modes || typeof draft.modes !== 'object') return null;
  const parsed = customColorsTheme({ base: base.id, colors: draft.modes as Modes }, base.theme);
  if (!parsed.ok) return null;
  return { base: base.id, modes: parsed.theme.modes, editing: draft.editing === 'dark' ? 'dark' : 'light' };
}

/** Hält Ausgangs-Theme und Farben kontogebunden über den Sprachwechsel (Nachbesserung PR #41); rendert erst im Client. */
export function CustomColorsForm(props: CustomColorsProps) {
  const scope = useFormScope();
  const client = useIsClient();
  if (!client) return null;
  const draft = customDraft(takeEntryDraft(CUSTOM_DRAFT, scope), props.bases);
  return <CustomColorsEditor {...props} initial={draft ?? { ...props.initial, editing: 'light' }} />;
}

/** „Eigene Farben“ mit Vorschau. Die Vorschau zeigt nur Werte, die `customColorsTheme` (dieselbe Prüfung wie beim Speichern) annimmt. */
export function CustomColorsEditor({ bases, initial, hasCustom, action: scoped }: Omit<CustomColorsProps, 'initial'> & { initial: { base: string; modes: Modes; editing?: ThemeMode } }) {
  const t = useTranslations('themes');
  const ts = useTranslations('settings');
  const action = useScopedAction(scoped);
  const { run, pending, failure } = useAdminCall();
  const [base, setBase] = useState(initial.base);
  const [modes, setModes] = useState<Modes>(initial.modes);
  const [editing, setEditing] = useState<ThemeMode>(initial.editing ?? 'light');
  const [saved, setSaved] = useState(false);
  const hold = useHoldDraft(CUSTOM_DRAFT, { base, modes, editing });
  const baseTheme = bases.find(b => b.id === base)?.theme ?? bases[0]?.theme;
  const checked = useMemo(() => (baseTheme ? customColorsTheme({ base, colors: modes }, baseTheme) : null), [base, baseTheme, modes]);
  const preview = checked?.ok ? checked.theme : null;
  const failures = preview ? contrastFailures(preview) : [];
  if (!baseTheme) return null;

  function chooseBase(id: string) {
    const next = bases.find(b => b.id === id);
    if (!next) return;
    setBase(id);
    setModes({ light: { ...next.theme.modes.light }, dark: { ...next.theme.modes.dark } });
    setSaved(false);
  }
  function setColor(token: ColorToken, value: string) {
    setModes(m => ({ ...m, [editing]: { ...m[editing], [token]: value.toLowerCase() } }));
    setSaved(false);
  }
  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    // Läuft die Sitzung dabei ab, bleibt der Stand für die Rückkehr nach der Anmeldung; gespeichert wird er verworfen.
    hold();
    const ok = await run(() => action({ base, colors: modes }));
    if (ok) clearForm(CUSTOM_DRAFT);
    setSaved(ok);
  }
  return (
    <form onSubmit={onSubmit} className="grid gap-4" noValidate>
      <p className="text-small text-muted-foreground">{t('customLead')}</p>
      <FormAlert code={failure} />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField id="custom-base" label={t('base')} value={base} onChange={e => chooseBase(e.target.value)} options={bases.map(b => ({ value: b.id, label: b.name }))} />
        <SelectField id="custom-mode" label={t('editMode')} value={editing} onChange={e => setEditing(e.target.value === 'dark' ? 'dark' : 'light')}
          options={THEME_MODES.map(m => ({ value: m, label: ts(m === 'light' ? 'modeLight' : 'modeDark') }))} />
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {EDITABLE.map(token => (
            <label key={token} htmlFor={`color-${token}`} className="flex items-center justify-between gap-3 rounded-md border border-border/40 bg-card px-3 py-2 text-small text-card-foreground">
              <span>{t(`tokens.${token}`)}</span>
              <input id={`color-${token}`} type="color" value={modes[editing][token]} onChange={e => setColor(token, e.target.value)}
                className="h-8 w-12 cursor-pointer rounded-sm border border-input bg-transparent focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none" />
            </label>
          ))}
        </div>
        <div className="grid content-start gap-2">
          <h3 className="text-small font-normal">{t('preview')}</h3>
          {preview && (
            // Die absichtlich eigenen Vorschau-Farben haben Vorrang vor den Textregeln der umgebenden Formularfläche.
            <div style={previewStyle(preview, editing)} className="grid gap-3 rounded-xl border border-border bg-background p-4 text-foreground!" data-testid="theme-preview">
              <p className="text-small">{t('previewBody')}</p>
              <div className="grid gap-2 rounded-lg border border-border bg-card p-3 text-card-foreground">
                <p className="font-semibold">{t('previewTitle')}</p>
                <p className="text-note text-muted-foreground!">{t('previewMuted')}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <span className="inline-flex h-9 items-center rounded-md bg-primary px-3 text-small font-normal text-primary-foreground">{t('previewPrimary')}</span>
                <span className="inline-flex h-9 items-center rounded-md bg-secondary px-3 text-small font-normal text-secondary-foreground">{t('previewSecondary')}</span>
                <span className="inline-flex h-9 items-center rounded-md bg-accent px-3 text-small font-normal text-accent-foreground">{t(`tokens.accent`)}</span>
              </div>
              <p className="text-small text-destructive">{t('previewWarning')}</p>
            </div>
          )}
        </div>
      </div>
      <ContrastList failures={failures} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending || !preview}>{t('saveCustom')}</Button>
        {saved && hasCustom && <StatusNote>{t('customSaved')}</StatusNote>}
      </div>
    </form>
  );
}
