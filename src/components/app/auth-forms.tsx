'use client';
import { Eye, EyeOff, ShieldCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter as useNextRouter } from 'next/navigation';
import { useState, type FormEvent, type ReactNode } from 'react';
import type { ActionFailure, ActionResult } from '@/app/_lib/errors';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';
import { StatusNote } from '@/components/ui/status-note';
import { Link, useRouter } from '@/i18n/navigation';
import { PasskeySignIn, type PasskeyLoginActions } from './passkey-sign-in';
import { BrandMark } from './brand';
import { FormAlert, useFieldError } from './form-alert';
import { Field } from './form-field';
import { CountrySelect, LanguageSelect, type CountryOption } from './settings-panels';
import { clearForm, discardBrowserDrafts } from './form-state';
import { useScopedAction, type ScopedAction } from './scoped-action';
import { TextLink } from './text-link';
import { useActionForm, usePersistentForm } from './use-action-form';

type Action<T> = (data: FormData) => Promise<ActionResult<T>>;

/** Rahmen der Anmelde-Seiten: Marke, Karte mit Titel und Einleitung, darunter ein Hinweis. */
export function AuthCard({ title, lead, children, footer }: { title: ReactNode; lead?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="mx-auto grid w-full max-w-sm gap-6 py-6 short:gap-3 short:py-0">
      <div className="justify-self-center"><BrandMark /></div>
      <Card className="grid gap-4 p-5">
        <div className="grid gap-1">
          <h1 className="text-title font-semibold tracking-tight">{title}</h1>
          {lead && <p className="text-small text-muted-foreground">{lead}</p>}
        </div>
        {children}
      </Card>
      {footer && <p className="text-center text-small text-muted-foreground">{footer}</p>}
    </div>
  );
}

export function PasswordInput({ id, name = 'password', autoComplete = 'current-password', invalid, describedBy }: { id: string; name?: string; autoComplete?: string; invalid?: boolean; describedBy?: string }) {
  const t = useTranslations('auth');
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input id={id} name={name} type={show ? 'text' : 'password'} data-no-persist="" autoComplete={autoComplete} required className="pr-11" aria-invalid={invalid || undefined} aria-describedby={describedBy} />
      <Button type="button" variant="quiet" size="icon" className="absolute right-0.5 top-1/2 size-10 -translate-y-1/2" aria-pressed={show} aria-label={t('showPassword')} onClick={() => setShow(s => !s)}>
        {show ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
      </Button>
    </div>
  );
}

export function SignInForm({ passkeyActions, action, next, expired, deleted = false }: { passkeyActions?: PasskeyLoginActions; action: Action<{ next: string | null }>; next?: string; expired: boolean; deleted?: boolean }) {
  const t = useTranslations('auth');
  const router = useNextRouter();
  // Rücksprung als fertiger Pfad (auch in der anderen Sprache); ohne ihn `/`, die Startadresse nach der Sprache des Kontos.
  const { formRef, onSubmit, pending, failure } = useActionForm('sign-in', action, data => router.replace(data.next ?? '/'));
  return (
    <AuthCard title={t('signInTitle')} lead={t('signInLead')} footer={<>{t('noAccount')} <TextLink href="/register">{t('register')}</TextLink></>}>
      {passkeyActions && <PasskeySignIn actions={passkeyActions} next={next} />}
      <form ref={formRef} onSubmit={onSubmit} className="grid gap-4" noValidate>
        {expired && <Notice icon={ShieldCheck}>{t('expired')}</Notice>}
        {deleted && <Notice icon={ShieldCheck}>{t('accountDeleted')}</Notice>}
        <FormAlert code={failure?.code} />
        <Input type="hidden" name="next" value={next ?? ''} />
        <Field id="email" label={t('email')}><Input id="email" name="email" type="email" autoComplete="username webauthn" required aria-invalid={failure ? true : undefined} /></Field>
        <Field id="password" label={t('password')}><PasswordInput id="password" invalid={!!failure} /></Field>
        <Button type="submit" size="lg" disabled={pending}>{t('signIn')}</Button>
        <TextLink href="/forgot-password" className="justify-self-center text-small">{t('forgot')}</TextLink>
      </form>
    </AuthCard>
  );
}

export function RegisterForm({ action, firstAccount, country, locale, countries }: { action: (form: FormData) => Promise<{ ok: true } | ActionFailure>; firstAccount: boolean; country: string; locale: string; countries: CountryOption[] }) {
  const t = useTranslations('auth');
  const router = useNextRouter();
  const [sent, setSent] = useState(false);
  const { formRef, onSubmit, pending, failure } = useActionForm('register', async form => { const result = await action(form); return result.ok ? { ok: true, data: {} } : result; }, () => { if (firstAccount) router.replace('/'); else setSent(true); });
  const fieldError = useFieldError(failure);
  const formError = failure && !failure.field ? failure.code : null;
  if (sent) return <AuthCard title={t('verifySentTitle')}><Done>{t('verifySent')}</Done><TextLink href="/sign-in">{t('backToSignIn')}</TextLink></AuthCard>;
  return (
    <AuthCard title={t('registerTitle')} lead={t('registerLead')} footer={firstAccount ? undefined : <>{t('haveAccount')} <TextLink href="/sign-in">{t('signIn')}</TextLink></>}>
      <form ref={formRef} onSubmit={onSubmit} className="grid gap-4" noValidate>
        {firstAccount && <Notice icon={ShieldCheck}>{t('firstAccount')}</Notice>}
        <FormAlert code={formError} />
        {firstAccount && (
          <Field id="setupCode" label={t('setupCode')} hint={t('setupCodeHint')} error={fieldError('setupCode')}>
            <Input id="setupCode" name="setupCode" autoComplete="off" autoCapitalize="characters" spellCheck={false} required data-no-persist
              aria-invalid={!!fieldError('setupCode') || undefined} aria-describedby={fieldError('setupCode') ? 'setupCode-error' : 'setupCode-hint'} />
          </Field>
        )}
        <Field id="name" label={t('name')} error={fieldError('name')}><Input id="name" name="name" autoComplete="name" required aria-invalid={!!fieldError('name') || undefined} aria-describedby={fieldError('name') ? 'name-error' : undefined} /></Field>
        <Field id="email" label={t('email')} error={fieldError('email')}><Input id="email" name="email" type="email" autoComplete="email" required aria-invalid={!!fieldError('email') || undefined} aria-describedby={fieldError('email') ? 'email-error' : undefined} /></Field>
        <Field id="password" label={t('password')} hint={t('passwordHint')} error={fieldError('password')}>
          <PasswordInput id="password" autoComplete="new-password" invalid={!!fieldError('password')} describedBy={fieldError('password') ? 'password-error' : 'password-hint'} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="country" label={t('country')} error={fieldError('country')}><CountrySelect id="country" defaultValue={country} options={countries} emptyLabel={t('chooseCountry')} required /></Field>
          <Field id="language" label={t('language')}><LanguageSelect id="language" defaultValue={locale} /></Field>
        </div>
        <Button type="submit" size="lg" disabled={pending}>{t('register')}</Button>
      </form>
    </AuthCard>
  );
}

/** Better Auths HTTP-Weg (`/api/auth`) für Passwort vergessen und neues Passwort; Fehler kommen als Code. */
async function postAuth(path: string, body: unknown): Promise<string | null> {
  try {
    const res = await fetch(`/api/auth${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (res.ok) return null;
    const data = await res.json().catch(() => ({})) as { code?: unknown };
    return typeof data.code === 'string' ? data.code : 'unknown';
  } catch {
    return 'unknown';
  }
}

function Done({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div role="status" className="grid gap-3">
      <StatusNote layout="block" announce={false}>{children}</StatusNote>
      {action}
    </div>
  );
}

export function ForgotPasswordForm({ byMail }: { byMail: boolean }) {
  const t = useTranslations('auth');
  const formRef = usePersistentForm('forgot-password');
  const [state, setState] = useState<{ pending: boolean; sent: boolean; code: string | null }>({ pending: false, sent: false, code: null });
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get('email') ?? '');
    setState({ pending: true, sent: false, code: null });
    const code = await postAuth('/request-password-reset', { email });
    if (code === null) clearForm('forgot-password');
    setState({ pending: false, sent: code === null, code });
  }
  const back = <TextLink href="/sign-in" className="text-small">{t('backToSignIn')}</TextLink>;
  return (
    <AuthCard title={t('forgotTitle')} lead={byMail ? t('forgotLead') : undefined} footer={back}>
      {!byMail ? <Notice icon={ShieldCheck}>{t('forgotNoMail')}</Notice>
        : state.sent ? <Done>{t('forgotSent')}</Done>
          : (
            <form ref={formRef} onSubmit={onSubmit} className="grid gap-4" noValidate>
              <FormAlert code={state.code} />
              <Field id="email" label={t('email')}><Input id="email" name="email" type="email" autoComplete="email" required /></Field>
              <Button type="submit" size="lg" disabled={state.pending}>{t('forgotSend')}</Button>
            </form>
          )}
    </AuthCard>
  );
}

export function ResetPasswordForm({ token }: { token: string }) {
  const t = useTranslations('auth');
  const [state, setState] = useState<{ pending: boolean; done: boolean; code: string | null }>({ pending: false, done: false, code: token ? null : 'INVALID_TOKEN' });
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const newPassword = String(new FormData(event.currentTarget).get('newPassword') ?? '');
    setState({ pending: true, done: false, code: null });
    const code = await postAuth('/reset-password', { token, newPassword });
    setState({ pending: false, done: code === null, code });
  }
  const signIn = <TextLink href="/sign-in" className="text-small">{t('backToSignIn')}</TextLink>;
  return (
    <AuthCard title={t('resetTitle')} footer={state.done ? undefined : signIn}>
      {state.done ? <Done action={<Button asChild size="lg"><Link href="/sign-in">{t('signIn')}</Link></Button>}>{t('resetDone')}</Done> : (
        <form onSubmit={onSubmit} className="grid gap-4" noValidate>
          <FormAlert code={state.code} />
          <Field id="newPassword" label={t('newPassword')} hint={t('passwordHint')}><PasswordInput id="newPassword" name="newPassword" autoComplete="new-password" describedBy="newPassword-hint" /></Field>
          <Button type="submit" size="lg" disabled={state.pending || !token}>{t('resetSave')}</Button>
        </form>
      )}
    </AuthCard>
  );
}

export function SignOutButton({ action: scoped }: { action: ScopedAction<[], unknown> }) {
  const t = useTranslations('auth');
  const action = useScopedAction(scoped);
  const router = useRouter();
  const [pending, setPending] = useState(false);
  return (
    <Button variant="outline" disabled={pending} onClick={async () => {
      setPending(true);
      await action();
      // Nach dem Abmelden bleibt kein Entwurf und kein letzter Wert des Kontos im Browser (#94).
      discardBrowserDrafts();
      router.replace('/sign-in');
      router.refresh();
    }}>
      {t('signOut')}
    </Button>
  );
}
