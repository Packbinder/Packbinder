import { signUpConfirmed as signUpServer } from '../../../../../tests/helpers/auth';
import { afterEach, expect, test, vi } from 'vitest';
import { authRequest, mailEnv, startTestRuntime, TEST_PASSWORD, validBody } from '../../../../../tests/helpers/auth';
import { useCleanup, useTmpDir } from '../../../../../tests/helpers/tmp';

import { resetSignInLimit } from '../../../../core/auth/sign-in-limit';
import { POST } from './route';

// Gegenlesen #83 (high): Die öffentliche Anmeldung las den ganzen Body vor der Drosselung und ohne Grenze. Jetzt: gesperrte Adresse 0 gelesene
// Bytes; sonst feste Grenze für alle Wege dieser Route, auch ohne oder mit falschem `Content-Length`.
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => { vi.useRealTimers(); resetSignInLimit(); });
const encoder = new TextEncoder();
const CHUNK = encoder.encode('x'.repeat(1024));
/** Unendlicher Strom, zählt die abgeholten Stücke; `highWaterMark: 0`, damit nichts auf Vorrat gelesen wird. */
function endless(head: string) {
  const stats = { pulled: 0 };
  const body = new ReadableStream<Uint8Array>({ pull(controller) { controller.enqueue(stats.pulled === 0 ? encoder.encode(head) : CHUNK); stats.pulled++; if (stats.pulled > 256) controller.close(); } }, { highWaterMark: 0 });
  return { stats, body };
}
const headers = (ip: string, type = 'application/json') => new Headers({ 'x-forwarded-for': ip, origin: 'http://localhost:3000', 'content-type': type });
const stream = (path: string, ip: string, body: ReadableStream<Uint8Array>, type?: string) =>
  new Request(`http://localhost:3000/api/auth${path}`, { method: 'POST', headers: headers(ip, type), body, duplex: 'half' } as RequestInit);
const signIn = (ip: string, email: string, password: string) => POST(authRequest('/sign-in/email', { body: { email, password }, headers: new Headers({ 'x-forwarded-for': ip }) }));
const form = (ip: string, text: string) => POST(new Request('http://localhost:3000/api/auth/sign-in/email', { method: 'POST', headers: headers(ip, 'application/x-www-form-urlencoded'), body: text }));
async function setup() {
  const rt = await startTestRuntime({ dir: tmp(), cleanup, env: { REGISTRATION_OPEN: 'true' } });
  await signUpServer(validBody('rate@example.test'));
  (await rt.auth.$context).rateLimit.enabled = true;
  return rt;
}

test('a locked address gets 429 before a single byte of the body is read', async () => {
  await setup();
  for (let i = 0; i < 3; i++) expect((await signIn('192.0.2.1', 'rate@example.test', 'invalid-password')).status).toBe(401);
  const { stats, body } = endless('{"email":"rate@example.test","password":"');
  const res = await POST(stream('/sign-in/email', '192.0.2.1', body));
  expect(res.status).toBe(429);
  expect(await res.json()).toMatchObject({ code: 'SIGN_IN_LIMIT' });
  expect(stats.pulled).toBe(0);
});

test.each(['application/json', 'application/x-www-form-urlencoded'])('a body above the limit stops with 413 while reading: %s, without Content-Length', async type => {
  await setup();
  const { stats, body } = endless(type === 'application/json' ? '{"email":"rate@example.test","password":"' : 'email=rate%40example.test&password=');
  const res = await POST(stream('/sign-in/email', '192.0.2.2', body, type));
  expect(res.status).toBe(413);
  expect(await res.json()).toMatchObject({ code: 'TOO_LARGE' });
  // Grenze 8 KiB, Stücke je 1 KiB: nicht mehr als die Grenze und ein Stück.
  expect(stats.pulled).toBeLessThanOrEqual(10);
  // Zu groß ist kein Fehlversuch: Die Anmeldung geht danach mit dem richtigen Passwort.
  expect((await signIn('192.0.2.2', 'rate@example.test', TEST_PASSWORD)).status).toBe(200);
});

test('a declared length above the limit is refused without reading; a wrong type stays 415', async () => {
  await setup();
  const { stats, body } = endless('{');
  const declared = stream('/sign-in/email', '192.0.2.3', body); declared.headers.set('content-length', String(192 * 1024 * 1024));
  expect((await POST(declared)).status).toBe(413);
  expect(stats.pulled).toBe(0);
  const other = endless('x');
  expect((await POST(stream('/sign-in/email', '192.0.2.3', other.body, 'text/plain'))).status).toBe(415);
  expect(other.stats.pulled).toBe(0);
});

test.each(['/sign-up/email', '/reset-password', '/change-password', '/sign-out'])('the other public way %s has the same limit', async path => {
  await startTestRuntime({ dir: tmp(), cleanup, env: { REGISTRATION_OPEN: 'true' } });
  const { stats, body } = endless('{"email":"new@example.test","password":"');
  expect((await POST(stream(path, '192.0.2.4', body))).status).toBe(413);
  expect(stats.pulled).toBeLessThanOrEqual(10);
});

test('the password reset with a mailer has the same limit', async () => {
  await startTestRuntime({ dir: tmp(), cleanup, env: mailEnv({ REGISTRATION_OPEN: 'true' }) });
  const { stats, body } = endless('{"email":"new@example.test","x":"');
  expect((await POST(stream('/request-password-reset', '192.0.2.4', body))).status).toBe(413);
  expect(stats.pulled).toBeLessThanOrEqual(10);
});

test('the password reset without a mailer answers without reading', async () => {
  await startTestRuntime({ dir: tmp(), cleanup, env: { REGISTRATION_OPEN: 'true', RESEND_API_KEY: '', MAIL_FROM: '' } });
  const { stats, body } = endless('{"email":"new@example.test"');
  expect((await POST(stream('/request-password-reset', '192.0.2.4', body))).status).toBe(200);
  expect(stats.pulled).toBe(0);
});

test('within the limit everything works as before: JSON and form, the last JSON key counts, a form needs one email', async () => {
  const rt = await setup();
  expect((await POST(new Request('http://localhost:3000/api/auth/sign-up/email', { method: 'POST', headers: headers('192.0.2.5'), body: JSON.stringify(validBody('new@example.test')) }))).status).toBe(200);
  expect((await signIn('192.0.2.5', 'new@example.test', TEST_PASSWORD)).status).toBe(403);
  rt.db.$client.prepare('UPDATE user SET email_verified = 1 WHERE email = ?').run('new@example.test');
  expect((await signIn('192.0.2.5', 'new@example.test', TEST_PASSWORD)).status).toBe(200);
  expect((await form('192.0.2.5', `email=new%40example.test&password=${encodeURIComponent(TEST_PASSWORD)}`)).status).toBe(200);
  expect((await form('192.0.2.5', `email=a%40example.test&email=new%40example.test&password=${encodeURIComponent(TEST_PASSWORD)}`)).status).toBe(400);
  // Doppelte E-Mail im JSON: gezählt wird der letzte Schlüssel, derselbe, den Better Auth prüft.
  const twice = (email: string, last: string, ip: string, password = 'invalid-password') =>
    POST(new Request('http://localhost:3000/api/auth/sign-in/email', { method: 'POST', headers: headers(ip), body: `{"email":"${email}","email":"${last}","password":"${password}"}` }));
  for (let i = 0; i < 3; i++) expect((await twice('other@example.test', 'rate@example.test', `198.51.100.${i + 1}`)).status).toBe(401);
  // Das Konto `rate@` ist gesperrt, auch von einer neuen Adresse und mit richtigem Passwort; das erste `email` zählte nicht.
  const locked = await signIn('198.51.100.9', 'rate@example.test', TEST_PASSWORD);
  expect(locked.status).toBe(429);
  expect((await signIn('198.51.100.9', 'new@example.test', TEST_PASSWORD)).status).toBe(200);
});

test('a body exactly at the limit is read and passed on, one byte above is refused', async () => {
  await setup();
  const payload = (size: number) => { const head = `{"email":"rate@example.test","password":"${TEST_PASSWORD}","x":"`; return head + 'x'.repeat(size - head.length - 2) + '"}'; };
  const send = (size: number) => POST(new Request('http://localhost:3000/api/auth/sign-in/email', { method: 'POST', headers: headers('192.0.2.6'), body: payload(size) }));
  expect((await send(8 * 1024)).status).not.toBe(413);
  expect((await send(8 * 1024 + 1)).status).toBe(413);
});

// Nachprüfung #83 (low): Ein stillstehender Strom hing unbegrenzt. Nach 10 s ohne Ende 408; auf `cancel()` wird nicht gewartet.
test('a stalled body ends with 408 after 10 seconds, even if cancel never settles', async () => {
  await setup();
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(encoder.encode('{"email":')); }, pull: () => new Promise(() => {}), cancel: () => { cancelled = true; return new Promise(() => {}); } });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const pending = POST(stream('/sign-in/email', '192.0.2.7', body));
  await vi.advanceTimersByTimeAsync(9_999);
  let settled = false; void pending.then(() => { settled = true; });
  await vi.advanceTimersByTimeAsync(0);
  expect(settled).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  const res = await pending;
  expect(res.status).toBe(408);
  expect(await res.json()).toMatchObject({ code: 'REQUEST_TIMEOUT' });
  expect(cancelled).toBe(true);
});

