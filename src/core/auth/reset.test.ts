import { signUpConfirmed as signUpServer } from '../../../tests/helpers/auth';
import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { GET, POST } from '../../app/api/auth/[...all]/route';
import {
  authRequest, cookieHeaders, fakeResend, mailEnv, startTestRuntime, TEST_PASSWORD, validBody,
} from '../../../tests/helpers/auth';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import type { Runtime } from '../runtime';
import { setPasswordAsAdmin } from './admin';
import { createAuth } from './auth';
import { withCritical } from './critical';
import { signInServer } from './policy';
import type { UserContext } from './types';

const tmp = useTmpDir();
const cleanup = useCleanup();
const NEW_PASSWORD = randomBytes(18).toString('base64url');
const NO_MAILER = 'Kein Mailversand eingerichtet: Bitte den Admin, ein neues Passwort zu setzen.';
afterEach(() => { vi.useRealTimers(); });

async function setup(withMailer = true) {
  const resend = fakeResend();
  const rt = await startTestRuntime({ dir: tmp(), env: withMailer ? mailEnv({ REGISTRATION_OPEN: 'true' }) : { REGISTRATION_OPEN: 'true' }, fetch: resend.fetch, cleanup });
  const admin = await signUpServer(validBody('admin@x.de'));
  const user = await signUpServer(validBody('u@x.de'));
  resend.mails.splice(0); resend.calls.splice(0);
  if (!withMailer) { rt.sendMail = null; rt.config.resendApiKey = null; rt.config.mailFrom = null; rt.auth = createAuth({ db: rt.db, config: rt.config, secret: (await rt.auth.$context).secret, sendMail: null }); }
  return { rt, resend, adminCtx: { userId: admin.user.id, role: 'admin' } as UserContext, userCtx: { userId: user.user.id, role: 'user' } as UserContext };
}
async function signIn(email: string, password = TEST_PASSWORD) {
  return cookieHeaders((await signInServer({ email, password })).headers);
}
async function sessionOf(headers: Headers) {
  return (await GET(authRequest('/get-session', { headers }))).json();
}
const requestReset = (email: string) => POST(authRequest('/request-password-reset', { body: { email } }));
const resetPassword = (token: string, newPassword = NEW_PASSWORD) => POST(authRequest('/reset-password', { body: { token, newPassword } }));
function tokenOf(mail: { text: string }) {
  return /[?&]token=([^&\s]+)/.exec(mail.text)![1];
}
function barrier() {
  let open!: () => void;
  const opened = new Promise<void>(resolve => { open = resolve; });
  return { wait: () => opened, open };
}
// Gibt dem Gegenspieler Zeit, an der Barriere vorbeizulaufen, falls der Abschnitt ihn nicht aufhält.
async function letRun(promise: Promise<unknown>, ms = 300) {
  await Promise.race([promise.catch(() => undefined), new Promise(resolve => setTimeout(resolve, ms))]);
}
// Hält den nächsten Aufruf von password.verify bzw. password.hash nach getaner Arbeit an.
async function pauseAfter(rt: Runtime, step: 'verify' | 'hash') {
  const ctx = await rt.auth.$context;
  const reached = barrier();
  const gate = barrier();
  // Schlägt ein Test vorher fehl, bliebe der prozessweite Abschnitt sonst für alle Folgetests belegt.
  cleanup(gate.open);
  const original = ctx.password[step] as (arg: never) => Promise<unknown>;
  let paused = false;
  (ctx.password as Record<string, unknown>)[step] = async (arg: never) => {
    const result = await original(arg);
    if (!paused) { paused = true; reached.open(); await gate.wait(); }
    return result;
  };
  return { reached: reached.wait, release: gate.open };
}

test('reset by mail: one mail, its token sets the new password, old sessions end, token is single-use', async () => {
  const { rt, resend } = await setup();
  const oldSession = await signIn('u@x.de');
  const answer = await requestReset('u@x.de');
  expect(answer.status).toBe(200);
  expect(resend.mails).toHaveLength(1);
  expect(resend.mails[0]).toMatchObject({ to: ['u@x.de'], subject: expect.stringContaining('Passwort') });
  expect(resend.mails[0].text).toContain(`${rt.config.baseUrl}/de/passwort-neu?token=`);
  const token = tokenOf(resend.mails[0]);
  expect((await resetPassword(token)).status).toBe(200);
  expect(await sessionOf(oldSession)).toBeNull();
  expect(await sessionOf(await signIn('u@x.de', NEW_PASSWORD))).toMatchObject({ user: { email: 'u@x.de' } });
  await expect(signIn('u@x.de')).rejects.toMatchObject({ statusCode: 401 });
  expect((await resetPassword(token, randomBytes(18).toString('base64url'))).status).toBe(400);
});
test('an expired reset token is refused', async () => {
  const { resend } = await setup();
  await requestReset('u@x.de');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.now() + 2 * 3_600_000);
  expect((await resetPassword(tokenOf(resend.mails[0]))).status).toBe(400);
  vi.useRealTimers();
  expect(await sessionOf(await signIn('u@x.de'))).toMatchObject({ user: { email: 'u@x.de' } });
});
test('an unknown address gets the same answer and no mail', async () => {
  const { resend } = await setup();
  const known = await (await requestReset('u@x.de')).json();
  const unknown = await requestReset('nobody@x.de');
  expect(unknown.status).toBe(200);
  expect(await unknown.json()).toEqual(known);
  expect(resend.mails).toHaveLength(1);
});
test('without a mailer the answer points to the admin, the same for known and unknown addresses', async () => {
  const { resend } = await setup(false);
  for (const email of ['u@x.de', 'nobody@x.de']) {
    const res = await requestReset(email);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ message: NO_MAILER });
  }
  expect(resend.calls).toHaveLength(0);
});
test('admin sets a password: new sign-in works, old sessions end', async () => {
  const { adminCtx, userCtx } = await setup(false);
  const oldSession = await signIn('u@x.de');
  await setPasswordAsAdmin(adminCtx, userCtx.userId, NEW_PASSWORD);
  expect(await sessionOf(oldSession)).toBeNull();
  expect(await sessionOf(await signIn('u@x.de', NEW_PASSWORD))).toMatchObject({ user: { email: 'u@x.de' } });
  await expect(signIn('u@x.de')).rejects.toMatchObject({ statusCode: 401 });
});
test('admin password too short is refused and the old password still works', async () => {
  const { adminCtx, userCtx } = await setup(false);
  await expect(setPasswordAsAdmin(adminCtx, userCtx.userId, 'kurz')).rejects.toMatchObject({ statusCode: 400, body: { code: 'PASSWORD_TOO_SHORT' } });
  await expect(setPasswordAsAdmin(adminCtx, userCtx.userId, 'x'.repeat(129))).rejects.toMatchObject({ statusCode: 400, body: { code: 'PASSWORD_TOO_LONG' } });
  expect(await sessionOf(await signIn('u@x.de'))).toMatchObject({ user: { email: 'u@x.de' } });
});
test('only an admin sets passwords', async () => {
  const { adminCtx, userCtx } = await setup(false);
  await expect(setPasswordAsAdmin(userCtx, adminCtx.userId, NEW_PASSWORD)).rejects.toMatchObject({ body: { code: 'FORBIDDEN' } });
  expect(await sessionOf(await signIn('admin@x.de'))).toMatchObject({ user: { email: 'admin@x.de' } });
});
test('if revoking the sessions fails, the old password is written back', async () => {
  const { rt, adminCtx, userCtx } = await setup(false);
  await signIn('u@x.de');
  rt.db.run(sql`CREATE TRIGGER fail_session_delete BEFORE DELETE ON session BEGIN SELECT RAISE(ABORT, 'simulated'); END`);
  await expect(setPasswordAsAdmin(adminCtx, userCtx.userId, NEW_PASSWORD)).rejects.toThrow();
  expect(await sessionOf(await signIn('u@x.de'))).toMatchObject({ user: { email: 'u@x.de' } });
  await expect(signIn('u@x.de', NEW_PASSWORD)).rejects.toMatchObject({ statusCode: 401 });
});
test('own password change ends all other sessions, whatever the client sends', async () => {
  const { rt } = await setup(false);
  // HTTP ohne revokeOtherSessions
  const current = await signIn('u@x.de');
  const other = await signIn('u@x.de');
  const res = await POST(authRequest('/change-password', { body: { currentPassword: TEST_PASSWORD, newPassword: NEW_PASSWORD }, headers: current }));
  expect(res.status).toBe(200);
  expect(await sessionOf(other)).toBeNull();
  const stillSignedIn = cookieHeaders(res.headers);
  expect(await sessionOf(stillSignedIn)).toMatchObject({ user: { email: 'u@x.de' } });
  // Server-Aufruf mit revokeOtherSessions: false
  const second = await signIn('u@x.de', NEW_PASSWORD);
  const { headers } = await withCritical(() => rt.auth.api.changePassword({
    body: { currentPassword: NEW_PASSWORD, newPassword: TEST_PASSWORD, revokeOtherSessions: false }, headers: stillSignedIn, returnHeaders: true,
  }));
  expect(await sessionOf(second)).toBeNull();
  expect(await sessionOf(cookieHeaders(headers))).toMatchObject({ user: { email: 'u@x.de' } });
});
test('a session cannot be created outside the section', async () => {
  const { rt } = await setup(false);
  await expect(rt.auth.api.signInEmail({ body: { email: 'u@x.de', password: TEST_PASSWORD } })).rejects.toMatchObject({ body: { code: 'FORBIDDEN' } });
});

test('barrier: sign-in with the old password paused after the check, then the admin sets a password', async () => {
  const { rt, adminCtx, userCtx } = await setup(false);
  const pause = await pauseAfter(rt, 'verify');
  const signingIn = signIn('u@x.de');
  await pause.reached();
  const setting = setPasswordAsAdmin(adminCtx, userCtx.userId, NEW_PASSWORD);
  await letRun(setting);
  pause.release();
  const [session] = await Promise.all([signingIn, setting]);
  expect(await sessionOf(session)).toBeNull();
});
test('barrier: admin sets a password paused after hashing, then a sign-in with the old password', async () => {
  const { rt, adminCtx, userCtx } = await setup(false);
  const pause = await pauseAfter(rt, 'hash');
  const setting = setPasswordAsAdmin(adminCtx, userCtx.userId, NEW_PASSWORD);
  await pause.reached();
  const signingIn = signIn('u@x.de');
  await letRun(signingIn);
  pause.release();
  await setting;
  await expect(signingIn).rejects.toMatchObject({ statusCode: 401 });
});
test('barrier: sign-in with the old password paused after the check, then a reset by mail', async () => {
  const { rt, resend } = await setup();
  await requestReset('u@x.de');
  const pause = await pauseAfter(rt, 'verify');
  const signingIn = signIn('u@x.de');
  await pause.reached();
  const resetting = resetPassword(tokenOf(resend.mails[0]));
  await letRun(resetting);
  pause.release();
  const [session, reset] = await Promise.all([signingIn, resetting]);
  expect(reset.status).toBe(200);
  expect(await sessionOf(session)).toBeNull();
});
test('barrier: reset by mail paused after hashing, then a sign-in with the old password', async () => {
  const { rt, resend } = await setup();
  await requestReset('u@x.de');
  const pause = await pauseAfter(rt, 'hash');
  const resetting = resetPassword(tokenOf(resend.mails[0]));
  await pause.reached();
  const signingIn = signIn('u@x.de');
  await letRun(signingIn);
  pause.release();
  expect((await resetting).status).toBe(200);
  await expect(signingIn).rejects.toMatchObject({ statusCode: 401 });
});
test('barrier: a direct server reset outside the section is refused while a sign-in is paused', async () => {
  const { rt, resend } = await setup();
  await requestReset('u@x.de');
  const token = tokenOf(resend.mails[0]);
  const pause = await pauseAfter(rt, 'verify');
  const signingIn = signIn('u@x.de');
  await pause.reached();
  await expect(rt.auth.api.resetPassword({ body: { token, newPassword: NEW_PASSWORD } })).rejects.toMatchObject({ body: { code: 'FORBIDDEN' } });
  pause.release();
  const session = await signingIn;
  // Nichts geändert: altes Passwort gilt, neues nicht, Sitzung aus dem alten Passwort ist rechtmäßig.
  await expect(signIn('u@x.de', NEW_PASSWORD)).rejects.toMatchObject({ statusCode: 401 });
  expect(await sessionOf(session)).toMatchObject({ user: { email: 'u@x.de' } });
  // Derselbe Aufruf im Abschnitt wirkt und beendet die Sitzung.
  await withCritical(() => rt.auth.api.resetPassword({ body: { token, newPassword: NEW_PASSWORD } }));
  expect(await sessionOf(session)).toBeNull();
});
test('barrier: a direct server reset inside the section waits for a paused sign-in and then ends its session', async () => {
  const { rt, resend } = await setup();
  await requestReset('u@x.de');
  const pause = await pauseAfter(rt, 'verify');
  const signingIn = signIn('u@x.de');
  await pause.reached();
  const resetting = withCritical(() => rt.auth.api.resetPassword({ body: { token: tokenOf(resend.mails[0]), newPassword: NEW_PASSWORD } }));
  await letRun(resetting);
  pause.release();
  const [session] = await Promise.all([signingIn, resetting]);
  expect(await sessionOf(session)).toBeNull();
});
test('a direct server password change outside the section is refused and changes nothing', async () => {
  const { rt } = await setup(false);
  const current = await signIn('u@x.de');
  await expect(rt.auth.api.changePassword({ body: { currentPassword: TEST_PASSWORD, newPassword: NEW_PASSWORD }, headers: current }))
    .rejects.toMatchObject({ body: { code: 'FORBIDDEN' } });
  await expect(signIn('u@x.de', NEW_PASSWORD)).rejects.toMatchObject({ statusCode: 401 });
  expect(await sessionOf(current)).toMatchObject({ user: { email: 'u@x.de' } });
});

test('the reset mail is in the language of the account and links to the page in that language', async () => {
  const { resend } = await setup();
  await signUpServer(validBody('en@x.de', { locale: 'en' }));
  resend.mails.splice(0); resend.calls.splice(0);
  await requestReset('en@x.de');
  await requestReset('u@x.de');
  const [en, de] = resend.mails;
  expect(en.subject).toBe('Packbinder: reset your password');
  expect(en.text).toMatch(/^Hello,/);
  expect(en.text).toContain('http://localhost:3000/en/reset-password?token=');
  expect(de.subject).toBe('Packbinder: Passwort zurücksetzen');
  expect(de.text).toContain('http://localhost:3000/de/passwort-neu?token=');
  expect((await resetPassword(tokenOf(en))).status).toBe(200);
  await expect(signInServer({ email: 'en@x.de', password: NEW_PASSWORD })).resolves.toBeTruthy();
});

// TCG-1: Mindestlänge 12 für neue und geänderte Passwörter; bestehende kürzere melden sich weiter an.
const ELEVEN = 'x'.repeat(11); const TWELVE = 'y'.repeat(12);
const tooShort = { body: { code: 'PASSWORD_TOO_SHORT' } };

test('new accounts need twelve characters, on the server path and over HTTP', async () => {
  await setup();
  await expect(signUpServer(validBody('short@x.de', { password: ELEVEN }))).rejects.toMatchObject(tooShort);
  const res = await POST(authRequest('/sign-up/email', { body: validBody('short2@x.de', { password: ELEVEN }) }));
  expect(res.status).toBe(400); expect((await res.json()).code).toBe('PASSWORD_TOO_SHORT');
  expect((await signUpServer(validBody('long@x.de', { password: TWELVE }))).user.email).toBe('long@x.de');
});
test('changing, resetting and the admin way need twelve characters too', async () => {
  const { adminCtx, userCtx, resend } = await setup();
  const session = await signIn('u@x.de');
  const change = await POST(authRequest('/change-password', { body: { currentPassword: TEST_PASSWORD, newPassword: ELEVEN }, headers: session }));
  expect(change.status).toBe(400); expect((await change.json()).code).toBe('PASSWORD_TOO_SHORT');
  await requestReset('u@x.de');
  const reset = await resetPassword(tokenOf(resend.mails[0]), ELEVEN);
  expect(reset.status).toBe(400); expect((await reset.json()).code).toBe('PASSWORD_TOO_SHORT');
  await expect(setPasswordAsAdmin(adminCtx, userCtx.userId, ELEVEN)).rejects.toMatchObject({ statusCode: 400, ...tooShort });
  await setPasswordAsAdmin(adminCtx, userCtx.userId, TWELVE);
  expect(await sessionOf(await signIn('u@x.de', TWELVE))).toMatchObject({ user: { email: 'u@x.de' } });
});
test('an existing password below the minimum still signs in', async () => {
  const { rt, userCtx } = await setup(false);
  const ctx = await rt.auth.$context; const old = 'kurz-alt';
  await ctx.internalAdapter.updatePassword(userCtx.userId, await ctx.password.hash(old));
  expect(await sessionOf(await signIn('u@x.de', old))).toMatchObject({ user: { email: 'u@x.de' } });
  const res = await POST(authRequest('/sign-in/email', { body: { email: 'u@x.de', password: old } }));
  expect(res.status).toBe(200);
});
// Security-Check TCG-5: Die Antwort wartet nicht auf den Mailversand (sonst verriete die Zeit, ob es das Konto gibt), und je Konto gehen
// höchstens drei Reset-Mails je Stunde hinaus; die Antwort bleibt dieselbe.
test.each([['hangs', true], ['fails', false]])('the answer does not wait for the mail: a mailer that %s still answers 200 like an unknown address', async (_label, hang) => {
  const calls: string[] = [];
  const fetchImpl = (async (url: string | URL | Request) => { calls.push(String(url)); if (hang) return new Promise<Response>(() => undefined); throw new Error('network down'); }) as typeof fetch;
  await startTestRuntime({ dir: tmp(), env: mailEnv({ REGISTRATION_OPEN: 'true' }), fetch: fetchImpl, cleanup });
  await signUpServer(validBody('u@x.de'));
  const known = await Promise.race([requestReset('u@x.de'), new Promise<null>(resolve => setTimeout(() => resolve(null), 2_000))]);
  expect(known?.status).toBe(200);
  expect(await known!.json()).toEqual(await (await requestReset('nobody@x.de')).json());
  expect(calls).toHaveLength(1);
});
test('the limit counts sent mails: using each token does not free a new mail', async () => {
  const { resend } = await setup();
  const answers = [];
  for (let i = 0; i < 4; i++) {
    answers.push(await (await requestReset('u@x.de')).json());
    if (resend.mails.length > i) expect((await resetPassword(tokenOf(resend.mails[i]), randomBytes(18).toString('base64url'))).status).toBe(200);
  }
  expect(new Set(answers.map(a => JSON.stringify(a))).size).toBe(1);
  expect(resend.mails).toHaveLength(3);
});
test('at most three reset mails per hour and account, the answer stays the same; another account is not affected', async () => {
  const { resend } = await setup();
  const answers = [];
  for (let i = 0; i < 4; i++) answers.push(await (await requestReset('u@x.de')).json());
  expect(new Set(answers.map(a => JSON.stringify(a))).size).toBe(1);
  expect(resend.mails.map(m => m.to)).toEqual(Array(3).fill(['u@x.de']));
  await requestReset('admin@x.de');
  expect(resend.mails).toHaveLength(4);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.now() + 3_600_000 + 1_000);
  await requestReset('u@x.de');
  expect(resend.mails).toHaveLength(5);
});
