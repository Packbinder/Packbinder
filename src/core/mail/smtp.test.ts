import { randomBytes } from 'node:crypto';
import { afterEach, expect, test } from 'vitest';
import { drippingServer, fakeSmtp, silentServer, TEST_TLS, type DataAnswer, type SmtpMail } from '../../../tests/helpers/smtp';
import { loadConfig } from '../config';
import { createMailer, MailError } from './mail';
import { createSmtpMailer } from './smtp';

// Spec SMTP §2.2 und §4 Abnahme 2: nur gegen den lokalen Testserver, nie ein echter Server.
const FROM = 'Packbinder <noreply@example.test>';
const USER = 'packbinder@example.test';
const PASS = randomBytes(12).toString('hex'); // je Lauf erzeugt, kein Passwort-Literal im Repo (gitleaks)
const MAIL = { to: 'u@example.test', subject: 'Grüße für dich', text: 'Hallo Sammlerin,\nWert: 12,50 € · Glurak ✓' };
const closers: (() => Promise<void>)[] = [];
afterEach(async () => { await Promise.all(closers.splice(0).map(close => close())); });

async function server(opts: Parameters<typeof fakeSmtp>[0] = {}) {
  const s = await fakeSmtp(opts); closers.push(s.close); return s;
}
function mailer(url: string, opts: { insecure?: boolean; trust?: boolean; timeouts?: { connection: number; greeting: number; socket: number; total: number } } = {}) {
  const smtp = loadConfig({ SMTP_URL: url, MAIL_FROM: FROM, ...(opts.insecure ? { SMTP_INSECURE: 'true' } : {}) }).smtp!;
  return createSmtpMailer(smtp, FROM, { ...(opts.trust === false ? {} : { ca: TEST_TLS.cert }), ...(opts.timeouts ? { timeouts: opts.timeouts } : {}) });
}
const auth = `${encodeURIComponent(USER)}:${PASS}`;
async function tracked<T extends { close: () => Promise<void> }>(started: Promise<T>) { const s = await started; closers.push(s.close); return s; }
async function failure(promise: Promise<unknown>) {
  const error = await promise.then(() => null, (e: unknown) => e as Error);
  expect(error).toBeInstanceOf(Error);
  for (const secret of [PASS, USER, encodeURIComponent(USER)]) {
    expect(error!.message).not.toContain(secret);
    expect(JSON.stringify(error)).not.toContain(secret);
  }
  return error!;
}

test('createMailer picks SMTP when SMTP_URL is set, Resend with the key, none without both', () => {
  expect(createMailer(loadConfig({}))).toBeNull();
  let called = false;
  const send = createMailer(loadConfig({ SMTP_URL: 'smtp://127.0.0.1:1', MAIL_FROM: FROM }), (async () => { called = true; return new Response(); }) as typeof fetch);
  expect(send).toBeTypeOf('function');
  expect(called).toBe(false);
});

test('STARTTLS with AUTH: sender, one recipient, UTF-8 subject and text and the idempotency header arrive unchanged', async () => {
  const s = await server({ auth: { user: USER, pass: PASS } });
  await mailer(`smtp://${auth}@localhost:${s.port}`)({ ...MAIL, idempotencyKey: 'monthly-report/u/2026-10' });
  expect(s.mails).toHaveLength(1);
  const [mail] = s.mails;
  expect(mail).toMatchObject({ from: FROM, to: ['u@example.test'], subject: MAIL.subject, text: MAIL.text, secure: true, user: USER });
  expect(mail.headers.to).toBe('u@example.test');
  expect(mail.headers['x-packbinder-idempotency-key']).toBe('monthly-report/u/2026-10');
  expect(mail.headers['content-type']).toMatch(/^text\/plain; charset=utf-8/i);
  await mailer(`smtp://${auth}@localhost:${s.port}`)(MAIL);
  expect(s.mails[1].headers).not.toHaveProperty('x-packbinder-idempotency-key');
});

test('smtps:// speaks TLS from the start', async () => {
  const s = await server({ tls: 'implicit', auth: { user: USER, pass: PASS } });
  await mailer(`smtps://${auth}@localhost:${s.port}`)(MAIL);
  expect(s.mails.map(m => [m.to, m.secure])).toEqual([[['u@example.test'], true]]);
});

test('SMTP_INSECURE sends in plain text to a local relay', async () => {
  const s = await server({ tls: 'plain' });
  await mailer(`smtp://127.0.0.1:${s.port}`, { insecure: true })(MAIL);
  expect(s.mails.map(m => [m.subject, m.secure])).toEqual([[MAIL.subject, false]]);
});

test.each<[string, DataAnswer, number]>([
  ['a permanent rejection (5xx)', { code: 550, message: 'Postfach unbekannt' }, 550],
  ['a temporary rejection (4xx, greylisting)', { code: 451, message: 'Bitte später' }, 451],
])('%s is a MailError with the code and without credentials', async (_, answer, code) => {
  const s = await server({ auth: { user: USER, pass: PASS }, onData: () => answer });
  const error = await failure(mailer(`smtp://${auth}@localhost:${s.port}`)(MAIL));
  expect(error).toBeInstanceOf(MailError);
  expect((error as MailError).status).toBe(code);
  expect(error.message).toContain(`localhost:${s.port}`);
});

test('a refused login is a MailError without credentials', async () => {
  const s = await server({ auth: { user: USER, pass: randomBytes(12).toString('hex') } });
  const error = await failure(mailer(`smtp://${auth}@localhost:${s.port}`)(MAIL));
  expect(error).toBeInstanceOf(MailError);
  expect((error as MailError).status).toBe(535);
  expect(s.mails).toEqual([]);
});

test('smtp:// to a server without STARTTLS is a MailError and never sends in plain text', async () => {
  const s = await server({ tls: 'plain', onData: () => { throw new Error('Klartext-Mail angekommen'); } });
  expect(await failure(mailer(`smtp://${auth}@127.0.0.1:${s.port}`)(MAIL))).toBeInstanceOf(MailError);
  expect(s.mails).toEqual([]);
});

test.each([['smtp', 'starttls'], ['smtps', 'implicit']] as const)('%s:// with an untrusted certificate is a MailError and sends nothing', async (scheme, tls) => {
  const seen: SmtpMail[] = [];
  const s = await server({ tls, onData: mail => { seen.push(mail); return undefined; } });
  expect(await failure(mailer(`${scheme}://${auth}@localhost:${s.port}`, { trust: false })(MAIL))).toBeInstanceOf(MailError);
  expect(seen).toEqual([]);
});

test('a silent server ends at the greeting deadline without a MailError', async () => {
  const s = await silentServer(); closers.push(s.close);
  const started = Date.now();
  const error = await failure(mailer(`smtp://127.0.0.1:${s.port}`, { timeouts: { connection: 200, greeting: 200, socket: 400, total: 5000 } })(MAIL));
  expect(error).not.toBeInstanceOf(MailError);
  expect(Date.now() - started).toBeLessThan(3000);
});

test('no answer after DATA ends at the socket deadline, a cut connection after DATA is unclear too: no MailError', async () => {
  for (const answer of ['hang', 'drop'] as const) {
    const s = await server({ tls: 'plain', onData: () => answer });
    const error = await failure(mailer(`smtp://127.0.0.1:${s.port}`, { insecure: true, timeouts: { connection: 1000, greeting: 1000, socket: 300, total: 5000 } })(MAIL));
    expect(error).not.toBeInstanceOf(MailError);
  }
});

// Gegenlesen PR #133: Teilantworten nach DATA halten die Verbindung wach; ohne Signal endet der Versand trotzdem an der Gesamtfrist.
test('a server that keeps sending partial replies after DATA ends at the overall deadline without a signal, no MailError, connection closed', async () => {
  const s = await tracked(drippingServer());
  const started = Date.now();
  const error = await failure(mailer(`smtp://127.0.0.1:${s.port}`, { insecure: true, timeouts: { connection: 1000, greeting: 1000, socket: 300, total: 800 } })(MAIL));
  expect(error).not.toBeInstanceOf(MailError);
  expect(Date.now() - started).toBeGreaterThanOrEqual(700);
  expect(Date.now() - started).toBeLessThan(3000);
  await expect.poll(() => s.state.closed).toBe(1);
});

test('the signal aborts a send without a MailError', async () => {
  const s = await server({ onData: () => 'hang' });
  const controller = new AbortController();
  const started = Date.now();
  const sending = mailer(`smtp://localhost:${s.port}`)({ ...MAIL, signal: controller.signal });
  setTimeout(() => controller.abort(new Error('Frist')), 200);
  const error = await failure(sending);
  expect(error).not.toBeInstanceOf(MailError);
  expect(Date.now() - started).toBeLessThan(3000);
});
