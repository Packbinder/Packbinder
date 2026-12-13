import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import de from '../../../messages/de.json';

vi.mock('next/navigation', async original => ({ ...await original<object>(), useRouter: () => ({}), usePathname: () => '/de', useParams: () => ({}), useSearchParams: () => new URLSearchParams() }));
const { ForgotPasswordForm, RegisterForm, SignInForm } = await import('./auth-forms');
const html = (node: ReactNode) => renderToStaticMarkup(<NextIntlClientProvider locale="de" messages={de} timeZone="UTC">{node}</NextIntlClientProvider>);

// Ohne Mail-Schlüssel nur der Hinweis „beim Admin melden“, kein Formular (Plan M5, A1).
test('forgot password without a mail key shows the admin hint, no form', () => {
  const out = html(<ForgotPasswordForm byMail={false} />);
  expect(out).toContain('kein Mailversand eingerichtet');
  expect(out).not.toContain('<form');
  expect(html(<ForgotPasswordForm byMail />)).toContain('<form');
});
// Nachbesserung 5: die Ländernamen kommen fertig vom Server, der Client rechnet nicht mit Intl.
test('the register form renders the country names it is given', () => {
  const out = html(<RegisterForm action={async () => ({ ok: true, data: {} })} firstAccount={false} country="DE" locale="de" countries={[{ code: 'DE', name: 'Testland' }]} />);
  expect(out).toContain('>Testland</option>');
  expect(out).not.toContain('Deutschland');
});

test('sign-in offers discoverable credentials in the username field', () => {
  const out = html(<SignInForm action={async () => ({ ok: true, data: { next: null } })} expired={false} />);
  expect(out).toMatch(/<input[^>]*autoComplete="username webauthn"/);
});
