import { expect, test } from 'vitest';
import { fakeResend, mailEnv, TEST_RESEND_KEY } from '../../../tests/helpers/auth';
import { loadConfig } from '../config';
import { createMailer, MailError } from './mail';

test('without a key there is no mailer', () => {
  expect(createMailer(loadConfig({}))).toBeNull();
});
test('the mailer posts to Resend with both headers and the message body', async () => {
  const resend = fakeResend();
  const send = createMailer(loadConfig(mailEnv()), resend.fetch)!;
  await send({ to: 'u@x.de', subject: 'Betreff', text: 'Hallo' });
  expect(resend.calls).toHaveLength(1);
  const [{ url, init }] = resend.calls;
  expect(url).toBe('https://api.resend.com/emails');
  expect(init.method).toBe('POST');
  expect(new Headers(init.headers).get('authorization')).toBe(`Bearer ${TEST_RESEND_KEY}`);
  expect(new Headers(init.headers).get('content-type')).toBe('application/json');
  expect(JSON.parse(String(init.body))).toEqual({ from: 'Packbinder <noreply@example.test>', to: ['u@x.de'], subject: 'Betreff', text: 'Hallo' });
});
test('a failed answer is a MailError with the status and without the key', async () => {
  const send = createMailer(loadConfig(mailEnv()), fakeResend(422).fetch)!;
  const error = await send({ to: 'u@x.de', subject: 'Betreff', text: 'Hallo' }).catch(e => e);
  expect(error).toBeInstanceOf(MailError);
  expect(error.status).toBe(422);
  expect(String(error.message)).not.toContain(TEST_RESEND_KEY);
  expect(JSON.stringify(error)).not.toContain(TEST_RESEND_KEY);
});
// Spec Monatsbericht §2.2: Idempotenzschlüssel als Resend-Kopfzeile und das Abbruchsignal an fetch; ohne beides wie bisher.
test('an idempotency key becomes the Resend header and the signal reaches fetch', async () => {
  const resend = fakeResend();
  const send = createMailer(loadConfig(mailEnv()), resend.fetch)!;
  const controller = new AbortController();
  await send({ to: 'u@x.de', subject: 'Betreff', text: 'Hallo', idempotencyKey: 'monthly-report/u/2026-10', signal: controller.signal });
  expect(new Headers(resend.calls[0].init.headers).get('idempotency-key')).toBe('monthly-report/u/2026-10');
  expect(resend.calls[0].init.signal).toBe(controller.signal);
  expect(JSON.parse(String(resend.calls[0].init.body))).toEqual({ from: 'Packbinder <noreply@example.test>', to: ['u@x.de'], subject: 'Betreff', text: 'Hallo' });
  await send({ to: 'u@x.de', subject: 'Betreff', text: 'Hallo' });
  expect(new Headers(resend.calls[1].init.headers).has('idempotency-key')).toBe(false);
  expect(resend.calls[1].init.signal).toBeUndefined();
});
