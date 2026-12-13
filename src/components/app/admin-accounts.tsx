'use client';

import { useFormatter, useTranslations } from 'next-intl';
import { useState } from 'react';
import type { ActionResult } from '@/app/_lib/errors';
import { useScopedActions, type ScopedAction } from './scoped-action';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAdminCall } from './admin-call';
import { ConfirmDialog, DialogForm, TriggerDialog } from './dialogs';
import { FormAlert, useErrorText } from './form-alert';
import { Field } from './form-field';
import { RowHead } from './row-head';
import { useActionForm } from './use-action-form';

type Result = ActionResult<object>;
export type AdminAccount = { id: string; email: string; name: string; role: 'admin' | 'user'; createdAt: number };
type Bound = {
  setRole: (userId: string, role: 'admin' | 'user') => Promise<Result>;
  setPassword: (userId: string, data: FormData) => Promise<Result>;
  remove: (userId: string) => Promise<Result>;
};
export type AccountActions = {
  setRole: ScopedAction<[string, 'admin' | 'user'], object>; setPassword: ScopedAction<[string, FormData], object>; remove: ScopedAction<[string], object>;
};

/** Neues Passwort setzen: der Weg für „Passwort vergessen“ ohne Mail. Das Feld wird nie zwischengespeichert. */
function PasswordForm({ account, action }: { account: AdminAccount; action: Bound['setPassword'] }) {
  const t = useTranslations('admin');
  const tc = useTranslations('common');
  const text = useErrorText();
  const [done, setDone] = useState(false);
  const { formRef, onSubmit, pending, failure } = useActionForm(`admin-password-${account.id}`, data => action(account.id, data), (_data, form) => { form.reset(); setDone(true); });
  const id = `password-${account.id}`;
  const error = failure ? text(failure.code) : undefined;
  return (
    <DialogForm ref={formRef} onSubmit={onSubmit} onChange={() => setDone(false)} noValidate title={t('passwordTitle', { email: account.email })} body={t('passwordBody')}
      pending={pending} cancelLabel={tc('close')} submit={t('passwordSave')}>
      <Field id={id} label={t('passwordNew')} error={error}>
        <Input id={id} name="password" type="password" autoComplete="new-password" data-no-persist required minLength={12} maxLength={128}
          aria-invalid={!!error || undefined} aria-describedby={error ? `${id}-error` : undefined} />
      </Field>
      {done && <p role="status" className="text-small">{t('passwordDone')}</p>}
    </DialogForm>
  );
}

/** Neues Passwort setzen: der Weg für „Passwort vergessen“ ohne Mail. Das Feld wird nie zwischengespeichert. */
function PasswordDialog({ account, action }: { account: AdminAccount; action: Bound['setPassword'] }) {
  const t = useTranslations('admin');
  return (
    <TriggerDialog trigger={<Button variant="outline" size="sm" aria-label={t('passwordFor', { email: account.email })}>{t('password')}</Button>}>
      <PasswordForm account={account} action={action} />
    </TriggerDialog>
  );
}

function DeleteDialog({ account, action }: { account: AdminAccount; action: Bound['remove'] }) {
  const t = useTranslations('admin');
  const tc = useTranslations('common');
  const { run, pending, failure } = useAdminCall();
  const [open, setOpen] = useState(false);
  return (
    <ConfirmDialog open={open} onOpenChange={setOpen} trigger={<Button variant="outline" size="sm" aria-label={t('deleteFor', { email: account.email })}>{tc('delete')}</Button>}
      onSubmit={event => { event.preventDefault(); void run(() => action(account.id), () => setOpen(false)); }} pending={pending} failure={failure} variant="destructive"
      title={t('deleteTitle', { email: account.email })} body={t('deleteBody')} submit={t('deleteConfirm')} />
  );
}

function AccountRow({ account, self, actions }: { account: AdminAccount; self: boolean; actions: Bound }) {
  const t = useTranslations('admin');
  const format = useFormatter();
  const { run, pending, failure } = useAdminCall();
  const next = account.role === 'admin' ? 'user' : 'admin';
  return (
    <Card as="li" variant="row" className="grid gap-3 py-4">
      <RowHead title={account.email} truncate detail={<>{account.name}, {t('since', { date: format.dateTime(new Date(account.createdAt), { dateStyle: 'medium' }) })}</>}>
        <div className="flex gap-1.5">
          {self && <Badge variant="outline">{t('you')}</Badge>}
          <Badge variant={account.role === 'admin' ? 'secondary' : 'muted'}>{t(account.role === 'admin' ? 'roleAdmin' : 'roleUser')}</Badge>
        </div>
      </RowHead>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" disabled={pending} onClick={() => void run(() => actions.setRole(account.id, next))}
          aria-label={t(next === 'admin' ? 'makeAdminFor' : 'makeUserFor', { email: account.email })}>
          {t(next === 'admin' ? 'makeAdmin' : 'makeUser')}
        </Button>
        <PasswordDialog account={account} action={actions.setPassword} />
        {!self && <DeleteDialog account={account} action={actions.remove} />}
      </div>
      <FormAlert code={failure} />
    </Card>
  );
}

/** Konten der Instanz (M2-Funktionen): Rolle, Passwort, Löschen. Der letzte Admin bleibt (Kern). */
export function AccountList({ accounts, selfId, actions }: { accounts: AdminAccount[]; selfId: string; actions: AccountActions }) {
  const t = useTranslations('admin');
  const bound = useScopedActions(actions)!;
  return <ul aria-label={t('accounts')} className="grid gap-3">{accounts.map(a => <AccountRow key={a.id} account={a} self={a.id === selfId} actions={bound} />)}</ul>;
}
