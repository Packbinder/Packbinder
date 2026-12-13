import { randomBytes } from 'node:crypto';
import { expect, test } from 'vitest';
import { POST } from '../../app/api/auth/[...all]/route';
import { authRequest, startTestRuntime, validBody } from '../../../tests/helpers/auth';
import { fakeSmtp, type SmtpMail } from '../../../tests/helpers/smtp';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { mailConfigured } from '../config';
import { confirmEmail } from '../auth/email-verification';
import { isRegistrationOpen, signInServer, signUpServer } from '../auth/policy';

// Spec SMTP §2.2 und §4 Abnahme 3: Registrierung mit Mailnachweis und Passwort-Reset mit ausschließlich SMTP (kein Resend-Schlüssel),
// mit denselben Erwartungen wie über Resend (registration-mail, confirm-email, reset). Nur gegen den lokalen Testserver.
const tmp = useTmpDir(); const cleanup = useCleanup();
const NEW_PASSWORD = randomBytes(18).toString('base64url');

async function setup() {
  const smtp = await fakeSmtp({ tls: 'plain' });
  cleanup(smtp.close);
  const rt = await startTestRuntime({ dir: tmp(), cleanup, env: { REGISTRATION_OPEN: 'true', RESEND_API_KEY: '', SMTP_URL: `smtp://127.0.0.1:${smtp.port}`, SMTP_INSECURE: 'true' } });
  return { rt, smtp };
}
/** Der Reset verschickt ohne zu warten (Security-Check TCG-5); die Mail kommt also etwas später an. */
async function arrived(mails: SmtpMail[], count: number) {
  for (let i = 0; i < 100 && mails.length < count; i++) await new Promise(resolve => setTimeout(resolve, 20));
  expect(mails).toHaveLength(count);
  return mails[count - 1];
}
const tokenIn = (mail: SmtpMail) => new URL(mail.text.match(/https?:\/\/\S+/)![0]).searchParams.get('token')!;

test('with only SMTP the instance has mail: registration opens and a new account confirms its address from the SMTP mail', async () => {
  const { rt, smtp } = await setup();
  expect(rt.config.resendApiKey).toBeNull();
  expect(mailConfigured(rt.config)).toBe(true);
  await signUpServer(validBody('admin@example.test'));
  expect(await isRegistrationOpen(rt.db, rt.config)).toBe(true);
  const member = await signUpServer(validBody('member@example.test'));
  const mail = await arrived(smtp.mails, 1);
  expect(mail).toMatchObject({ from: 'Packbinder <noreply@example.test>', to: ['member@example.test'] });
  expect(confirmEmail(rt.db, tokenIn(mail))).toBe(true);
  expect(rt.db.$client.prepare('SELECT email_verified FROM user WHERE id = ?').get(member.user.id)).toEqual({ email_verified: 1 });
});

test('with only SMTP a password reset arrives over SMTP and its token sets the new password', async () => {
  const { rt, smtp } = await setup();
  await signUpServer(validBody('admin@example.test'));
  await signUpServer(validBody('u@example.test'));
  confirmEmail(rt.db, tokenIn(await arrived(smtp.mails, 1)));
  const answer = await POST(authRequest('/request-password-reset', { body: { email: 'u@example.test' } }));
  expect(answer.status).toBe(200);
  const mail = await arrived(smtp.mails, 2);
  expect(mail).toMatchObject({ to: ['u@example.test'], subject: expect.stringContaining('Passwort') });
  expect(mail.text).toContain(`${rt.config.baseUrl}/de/passwort-neu?token=`);
  expect((await POST(authRequest('/reset-password', { body: { token: tokenIn(mail), newPassword: NEW_PASSWORD } }))).status).toBe(200);
  await expect(signInServer({ email: 'u@example.test', password: NEW_PASSWORD })).resolves.toBeTruthy();
});
