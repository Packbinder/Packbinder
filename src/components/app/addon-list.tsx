'use client';
import { ChevronRight } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import type { ActionResult } from '@/app/_lib/errors';
import { useScopedActions, type ScopedAction } from './scoped-action';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Link } from '@/i18n/navigation';
import { useAdminCall } from './admin-call';
import { FormAlert } from './form-alert';

type Label = { de: string; en: string };
export type AddonEntry = { id: string; name: Label; description: Label; enabled: boolean; pages: { path: string; name: Label }[] };

function AddonItem({ addon, toggle }: { addon: AddonEntry; toggle?: (id: string, enabled: boolean) => Promise<ActionResult<object>> }) {
  const t = useTranslations('addons');
  const locale = useLocale() as 'de' | 'en';
  const { run, pending, failure } = useAdminCall();
  const [on, setOn] = useState(addon.enabled);
  const name = addon.name[locale];
  return (
    <Card variant="row" as="li" className="grid gap-3 py-4">
      <div className="flex items-start justify-between gap-3">
        <div className="grid min-w-0 gap-1">
          <h2 className="font-semibold">{name}</h2>
          <p className="text-small text-muted-foreground">{addon.description[locale]}</p>
        </div>
        {toggle ? (
          <Switch checked={on} disabled={pending} aria-label={t('toggle', { name })}
            onCheckedChange={async value => { setOn(value); if (!(await run(() => toggle(addon.id, value)))) setOn(!value); }} />
        ) : <Badge variant={addon.enabled ? 'secondary' : 'muted'}>{t(addon.enabled ? 'on' : 'off')}</Badge>}
      </div>
      {addon.enabled && addon.pages.length > 0 && (
        <ul className="grid gap-1">
          {addon.pages.map(page => (
            <li key={page.path}>
              <Link href={{ pathname: '/settings/addons/[addon]/[...path]', params: { addon: addon.id, path: page.path.split('/').filter(Boolean) } }}
                className="flex items-center justify-between gap-2 rounded-md px-2 py-2 text-small font-normal outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-[3px] focus-visible:ring-ring">
                {page.name[locale]}<ChevronRight aria-hidden className="size-4" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      <FormAlert code={failure} />
    </Card>
  );
}

/** Addons der Instanz (Spec §8.6): Beschreibung, Schalter für den Admin, Seiten eingeschalteter Addons. */
export function AddonList({ addons, toggle }: { addons: AddonEntry[]; toggle?: ScopedAction<[string, boolean], object> }) {
  const t = useTranslations('addons');
  const bound = useScopedActions(toggle ? { toggle } : undefined)?.toggle;
  return <ul aria-label={t('title')} className="grid gap-3">{addons.map(a => <AddonItem key={a.id} addon={a} toggle={bound} />)}</ul>;
}
