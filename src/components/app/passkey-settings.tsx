'use client';
import { browserSupportsWebAuthn, startRegistration } from '@simplewebauthn/browser';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SignOutButton } from './auth-forms';
import { ConfirmDialog } from './dialogs';
import { FormAlert } from './form-alert';
import { Field } from './form-field';
import { passkeyCancelled } from './passkey-sign-in';
import { useScopedAction } from './scoped-action';
import { Panel } from './settings-panels';
type Key = Awaited<ReturnType<typeof import('@/core/auth/passkey').listOwnPasskeys>>[number];
type Actions = {
  options: typeof import('@/app/_lib/passkey-actions').registerPasskeyOptions;
  verify: typeof import('@/app/_lib/passkey-actions').registerPasskey;
  remove: typeof import('@/app/_lib/passkey-actions').deletePasskey;
  signOut: typeof import('@/app/_lib/auth-actions').signOut;
};
const subscribe = () => () => {};
function deviceName(ua: string): string {
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  const system = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Macintosh/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return browser && system ? `${browser} (${system})` : '';
}
export function PasskeySettings({ keys, actions, freshUntil, initiallyFresh }: { keys: Key[]; actions: Actions; freshUntil: number; initiallyFresh: boolean }) {
  const t = useTranslations('passkey'); const locale = useLocale(); const router = useRouter();
  const options = useScopedAction(actions.options); const verify = useScopedAction(actions.verify); const remove = useScopedAction(actions.remove);
  const supported = useSyncExternalStore(subscribe, browserSupportsWebAuthn, () => false);
  const suggested = useSyncExternalStore(subscribe, () => deviceName(navigator.userAgent) || `${t('defaultName')} ${new Date().toLocaleDateString(locale)}`, () => '');
  const [name, setName] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState(initiallyFresh); const [failure, setFailure] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  useEffect(() => { const timer = setTimeout(() => setFresh(false), Math.max(0, freshUntil - Date.now())); return () => clearTimeout(timer); }, [freshUntil]);
  async function add() {
    setBusy(true); setFailure(null);
    try {
      const result = await options(name ?? suggested);
      if (!result.ok) { setFailure(result.code); if (result.code === 'SESSION_NOT_FRESH') setFresh(false); return; }
      const response = await startRegistration({ optionsJSON: result.data });
      const saved = await verify(name ?? suggested, response);
      if (saved.ok) router.refresh();
      else { setFailure(saved.code); if (saved.code === 'SESSION_NOT_FRESH') setFresh(false); }
    } catch (error) { if (!passkeyCancelled(error)) setFailure('PASSKEY_FAILED'); }
    finally { setBusy(false); }
  }
  async function deleteKey(id: string) {
    setBusy(true); setFailure(null);
    try {
      const result = await remove(id);
      if (result.ok) { setDeleting(null); router.refresh(); }
      else { setFailure(result.code); if (result.code === 'SESSION_NOT_FRESH') { setFresh(false); setDeleting(null); } }
    } catch { setFailure('PASSKEY_FAILED'); }
    finally { setBusy(false); }
  }
  return <Panel title={t('title')} description={t('body')}>
    {keys.length === 0 ? <p className="text-small text-muted-foreground">{t('empty')}</p> : <ul className="grid gap-3">{keys.map(key => <li key={key.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-border/40 py-3">
      <div className="min-w-0"><p className="break-words font-normal">{key.name}</p><p className="text-small text-muted-foreground">{key.backedUp ? t('synced') : t('device')}{key.createdAt && <> · <time dateTime={key.createdAt}>{new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(key.createdAt))}</time></>}</p></div>
      {fresh && <ConfirmDialog trigger={<Button type="button" size="sm" variant="outline" disabled={busy}>{t('remove')}</Button>} open={deleting === key.id} onOpenChange={open => { setDeleting(open ? key.id : null); setFailure(null); }}
        title={t('removeTitle', { name: key.name })} body={t('removeBody')} submit={t('remove')} variant="destructive" pending={busy} failure={failure}
        onSubmit={event => { event.preventDefault(); void deleteKey(key.id); }} />}
    </li>)}</ul>}
    <FormAlert code={deleting ? null : failure} />
    {!fresh ? <div className="grid gap-3"><p className="text-small text-muted-foreground">{t('stale')}</p><div><SignOutButton action={actions.signOut} /></div></div>
      : !supported ? <p className="text-small text-muted-foreground">{t('unsupported')}</p>
      : keys.length >= 10 ? <p className="text-small text-muted-foreground">{t('limit')}</p>
      : <form className="grid gap-3" onSubmit={event => { event.preventDefault(); void add(); }}><Field id="passkey-name" label={t('name')}><Input id="passkey-name" value={name ?? suggested} onChange={event => setName(event.target.value)} required maxLength={64} autoComplete="off" /></Field><div><Button type="submit" variant="outline" disabled={busy}>{t('add')}</Button></div></form>}
  </Panel>;
}
