import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import de from '../../../messages/de.json';
import en from '../../../messages/en.json';

vi.mock('next/navigation', async original => ({ ...await original<object>(), useRouter: () => ({}), usePathname: () => '/de', useParams: () => ({}), useSearchParams: () => new URLSearchParams() }));
const { DataForms, DeleteAccountForm, PasswordForm } = await import('./account-settings');
const { SignInForm } = await import('./auth-forms');
const html = (node: ReactNode, locale: 'de' | 'en' = 'de') => renderToStaticMarkup(<NextIntlClientProvider locale={locale} messages={locale === 'de' ? de : en} timeZone="UTC">{node}</NextIntlClientProvider>);
const ok = async () => ({ ok: true as const, data: {} });

// Passwortfelder landen nie im Formularspeicher (Lehre aus M5a): jedes trägt data-no-persist.
test('password form: both fields are password inputs that are never persisted', () => {
  const out = html(<PasswordForm action={ok} />);
  const input = (name: string) => out.match(new RegExp(`<input[^>]*name="${name}"[^>]*/>`))?.[0] ?? '';
  for (const name of ['currentPassword', 'newPassword']) {
    expect(input(name)).toContain('type="password"');
    expect(input(name)).toContain('data-no-persist=""');
  }
  expect(input('newPassword')).toContain('autoComplete="new-password"');
  expect(input('currentPassword')).toContain('autoComplete="current-password"');
  expect(out).toContain('Aktuelles Passwort');
});

test('data: export links to the download routes, restore states the limit', () => {
  const out = html(<DataForms maxBytes={20 * 1024 * 1024} />);
  expect(out).toMatch(/<a[^>]*href="\/api\/export"[^>]*download=""/);
  expect(out).toMatch(/<a[^>]*href="\/api\/export.csv"[^>]*download=""/);
  expect(out).toContain('Höchstens 20 MB.');
  expect(out).toMatch(/<input[^>]*type="file"[^>]*accept="application\/json,.json"/);
  expect(html(<DataForms maxBytes={5 * 1024 * 1024} />, 'en')).toContain('At most 5 MB.');
});

test('delete account: the confirmation word is named in the label, in both languages', () => {
  expect(html(<DeleteAccountForm action={ok} />)).toContain('Zum Bestätigen „LÖSCHEN“ eintippen');
  expect(html(<DeleteAccountForm action={ok} />, 'en')).toContain('Type “DELETE” to confirm');
  expect(html(<DeleteAccountForm action={ok} />)).toMatch(/<input[^>]*name="confirm"/);
});

test('after deleting, the sign-in page says so', () => {
  const action = async () => ({ ok: true as const, data: { next: null } });
  expect(html(<SignInForm action={action} expired={false} deleted />)).toContain('Dein Konto und alle deine Daten sind gelöscht.');
  expect(html(<SignInForm action={action} expired={false} />)).not.toContain('gelöscht');
});

test('passkeys show display data in both languages and ask stale sessions to sign in again', async () => {
  const { PasskeySettings } = await import('./passkey-settings');
  const keys = [{ id: 'key', name: 'Laptop', backedUp: true, createdAt: '2026-11-12T12:00:00.000Z' }];
  const node = <PasskeySettings keys={keys} actions={{ options: ok, verify: ok, remove: ok, signOut: ok } as never} freshUntil={0} initiallyFresh={false} />;
  const german = html(node); const english = html(node, 'en');
  expect(german).toContain('Laptop'); expect(german).toContain('synchronisiert');
  expect(german).toContain('Bitte melde dich neu an, um Passkeys zu ändern.');
  expect(english).toContain('synced'); expect(english).toContain('Please sign in again to change passkeys.');
  expect(german).not.toContain('Passkey hinzufügen'); expect(english).not.toContain('Add passkey');
});

test('account deletion starts closed inside the shared disclosure', () => {
  const out = html(<DeleteAccountForm action={ok} />);
  expect(out).toMatch(/<details[^>]*><summary[^>]*>Konto löschen<\/summary>/);
  expect(out).not.toMatch(/<details[^>]*open/);
});
