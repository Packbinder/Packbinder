'use client';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { CheckInput } from '@/components/ui/radio';
import { Switch } from '@/components/ui/switch';
import { useAdminCall } from './admin-call';
import { SwitchRow } from './admin-instance';
import { FormAlert } from './form-alert';
import { useScopedActions, type ScopedAction } from './scoped-action';
import { ThemePreview, type ThemePreviewColors } from './theme-preview';

type AdminTheme = { id: string; name: string; enabled: boolean; preview: ThemePreviewColors };

/** Eine Zeile je mitgeliefertem Theme: Vorschau, Name, „Für Konten zur Auswahl“ und „Standard“. Der Standard bleibt eingeschaltet. */
function ThemeRow({ theme, isDefault, enable, setDefault }: {
  theme: AdminTheme; isDefault: boolean; enable: (id: string, value: boolean) => Promise<boolean>; setDefault: (id: string) => Promise<boolean>;
}) {
  const t = useTranslations('themes');
  const [on, setOn] = useState(theme.enabled);
  async function toggle(value: boolean) { setOn(value); if (!(await enable(theme.id, value))) setOn(!value); }
  const id = `theme-${theme.id}`;
  return (
    <Card as="li" variant="row" className="grid gap-3 px-4 py-3 sm:grid-cols-[1fr_auto_auto] sm:items-center sm:gap-6">
      <div className="flex min-w-0 items-center gap-3">
        <ThemePreview colors={theme.preview} />
        <span className="truncate font-normal">{theme.name}</span>
        {isDefault && <Badge variant="secondary">{t('defaultBadge')}</Badge>}
      </div>
      <div className="flex items-center justify-between gap-3 sm:justify-start">
        <label htmlFor={id} className="text-small"><span className="sr-only">{theme.name}: </span>{t('available')}</label>
        <Switch id={id} checked={isDefault || on} disabled={isDefault} aria-describedby={isDefault ? `${id}-hint` : undefined} onCheckedChange={toggle} />
      </div>
      <label className="flex items-center gap-2 text-small">
        <CheckInput type="radio" name="theme-default" checked={isDefault} disabled={!on && !isDefault} onChange={() => setDefault(theme.id)} aria-label={t('defaultFor', { name: theme.name })} />
        <span aria-hidden>{t('defaultBadge')}</span>
      </label>
      {isDefault && <p id={`${id}-hint`} className="text-note text-muted-foreground sm:col-span-3">{t('defaultStaysOn')}</p>}
    </Card>
  );
}

/**
 * Themes der Instanz (Plan M5d, Spec §4.3; Erklärung und Vorschau nach Rückmeldung Oliver 23.10.2026): welche mitgelieferten
 * Themes Konten unter „Aussehen“ wählen können, welches der Standard ist, und ob eigene Themes erlaubt sind.
 */
export function AdminThemes({ themes, defaultId, allowCustom, actions: scoped }: {
  themes: AdminTheme[]; defaultId: string; allowCustom: boolean;
  actions: { enable: ScopedAction<[string, boolean], object>; setDefault: ScopedAction<[string], object>; allowCustom: ScopedAction<[boolean], object> };
}) {
  const t = useTranslations('themes');
  const actions = useScopedActions(scoped)!;
  const { run, failure } = useAdminCall();
  const [current, setCurrent] = useState(defaultId);
  async function setDefault(id: string) {
    const before = current; setCurrent(id);
    const ok = await run(() => actions.setDefault(id));
    if (!ok) setCurrent(before);
    return ok;
  }
  return (
    <div className="grid gap-4">
      <FormAlert code={failure} />
      <ul aria-label={t('shippedList')} className="grid gap-2">
        {themes.map(th => <ThemeRow key={th.id} theme={th} isDefault={th.id === current} enable={(id, value) => run(() => actions.enable(id, value))} setDefault={setDefault} />)}
      </ul>
      <ul className="grid gap-2">
        <SwitchRow id="themes-custom" label={t('allowCustom')} checked={allowCustom} onChange={actions.allowCustom} />
      </ul>
    </div>
  );
}
