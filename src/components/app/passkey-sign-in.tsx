'use client';
import { browserSupportsWebAuthn, browserSupportsWebAuthnAutofill, startAuthentication, WebAuthnAbortService } from '@simplewebauthn/browser';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from 'react';
import { Button } from '@/components/ui/button';
import { FormAlert } from './form-alert';
import { discardBrowserDrafts } from './form-state';
export type PasskeyLoginActions = {
  options: typeof import('@/app/_lib/auth-actions').passkeyOptions;
  verify: typeof import('@/app/_lib/auth-actions').signInPasskey;
};
const subscribe = () => () => {};
export function passkeyCancelled(error: unknown): boolean {
  const e = error as { name?: string; code?: string; cause?: { name?: string } } | null;
  return e?.name === 'NotAllowedError' || e?.name === 'AbortError' || e?.code === 'ERROR_CEREMONY_ABORTED' || e?.cause?.name === 'NotAllowedError' || e?.cause?.name === 'AbortError';
}
export function PasskeySignIn({ actions, next }: { actions: PasskeyLoginActions; next?: string }) {
  const { options: optionsAction, verify: verifyAction } = actions;
  const t = useTranslations('passkey'); const router = useRouter();
  const supported = useSyncExternalStore(subscribe, browserSupportsWebAuthn, () => false);
  const [busy, setBusy] = useState(false); const [failure, setFailure] = useState<string | null>(null);
  const generation = useRef(0);
  const pendingOptions = useRef<ReturnType<PasskeyLoginActions['options']> | null>(null);
  const run = useCallback(async (conditional: boolean) => {
    const mine = ++generation.current;
    if (!conditional) { WebAuthnAbortService.cancelCeremony(); setBusy(true); setFailure(null); }
    let optionsReady = false;
    try {
      // Let an earlier options response set its cookie before requesting the active challenge.
      await pendingOptions.current?.catch(() => undefined);
      if (mine !== generation.current) return;
      const pending = optionsAction(); pendingOptions.current = pending;
      const options = await pending;
      if (pendingOptions.current === pending) pendingOptions.current = null;
      if (mine !== generation.current) return;
      if (!options.ok) { if (!conditional) setFailure(options.code); return; }
      optionsReady = true;
      const response = await startAuthentication({ optionsJSON: options.data, useBrowserAutofill: conditional });
      if (mine !== generation.current) return;
      const result = await verifyAction(response, next ?? '');
      if (result.ok) { discardBrowserDrafts(); router.replace(result.data.next ?? '/'); router.refresh(); }
      else setFailure(result.code);
    } catch (error) {
      // Some browsers advertise Conditional UI while their authenticator backend cannot run it.
      const unavailable = conditional && (error as { name?: string })?.name === 'NotSupportedError';
      if (mine === generation.current && (!conditional || optionsReady) && !unavailable && !passkeyCancelled(error)) setFailure('PASSKEY_FAILED');
    }
    finally { if (!conditional) setBusy(false); }
  }, [optionsAction, verifyAction, next, router]);
  const cancel = useCallback(() => { generation.current++; WebAuthnAbortService.cancelCeremony(); }, []);
  const runConditional = useEffectEvent(() => { void run(true); });
  useEffect(() => {
    let active = true;
    if (supported) void browserSupportsWebAuthnAutofill().then(yes => { if (yes && active) runConditional(); }).catch(() => {});
    return () => { active = false; cancel(); };
  }, [supported, cancel]);
  if (!supported) return null;
  return <div className="grid gap-3"><Button type="button" size="lg" variant="outline" disabled={busy} onClick={() => void run(false)}>{t('signIn')}</Button><FormAlert code={failure} /></div>;
}
