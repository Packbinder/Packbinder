import { sql } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { GET, POST } from '../../app/api/auth/[...all]/route';
import {
  authRequest, cookieHeaders, countRole, countUsers, ctxOf, runKillDuringSignUp, setupCodeHeaders, startTestRuntime, validBody,
} from '../../../tests/helpers/auth';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { closeDatabase, openDatabase } from '../db/client';
import { startRuntime, stopRuntime, type Runtime } from '../runtime';
import { listUsers, setRole } from './admin';
import { withCritical } from './critical';
import { registrationState, setRegistrationLimit, setRegistrationOpen, signUpServer } from './policy';
import { readSetupCode, setupCodePath } from './setup-code';
import { existsSync, rmSync, writeFileSync } from 'node:fs';

const tmp = useTmpDir();
const cleanup = useCleanup();
const start = (env: Record<string, string> = {}, dir = tmp()) => startTestRuntime({ dir, env, cleanup });
const signUp = (email: string) => signUpServer(validBody(email));
// Auf leerer Instanz mit dem Einrichtungscode aus dem Datenordner (Spec Erster Start §2); danach gibt es keine Datei mehr.
const signUpHttp = (email: string, headers = setupCodeHeaders()) => POST(authRequest('/sign-up/email', { body: validBody(email), headers }));
const signUpPublic = (email: string, setupCode?: string | null) => signUpServer(validBody(email), { public: true, setupCode });
const codeOf = (rt: Runtime) => readSetupCode(rt.config)!;
const invalidCode = { statusCode: 403, body: { code: 'SETUP_CODE_INVALID' } };
function failAccountInsert(rt: Runtime) {
  rt.db.run(sql`CREATE TRIGGER fail_account BEFORE INSERT ON account BEGIN SELECT RAISE(ABORT, 'simulated'); END`);
}
function barrier() {
  let open!: () => void;
  const opened = new Promise<void>(resolve => { open = resolve; });
  return { wait: () => opened, open };
}
async function admins(rt: Runtime) {
  const a = await signUp('a@x.de');
  await setRegistrationOpen(ctxOf(a.user), true);
  const b = await signUp('b@x.de');
  await setRole(ctxOf(a.user), b.user.id, 'admin');
  expect(countRole(rt.db, 'admin')).toBe(2);
  return [ctxOf(a.user), { userId: b.user.id, role: 'admin' as const }];
}

test('registrationState: the form shows on an empty instance even when closed, then follows the setting', async () => {
  await start({ REGISTRATION_OPEN: 'false' });
  expect(await registrationState()).toEqual({ open: true, firstAccount: true });
  const a = await signUp('a@x.de');
  expect(await registrationState()).toEqual({ open: false, firstAccount: false });
  await setRegistrationOpen(ctxOf(a.user), true);
  expect(await registrationState()).toEqual({ open: true, firstAccount: false });
});
test('registrationState follows REGISTRATION_OPEN without a stored setting', async () => {
  await start({ REGISTRATION_OPEN: 'true' });
  await signUp('a@x.de');
  expect(await registrationState()).toEqual({ open: true, firstAccount: false });
});
test('first account on an empty instance becomes admin, even with registration closed', async () => {
  await start({ REGISTRATION_OPEN: 'false' });
  const a = await signUp('a@x.de');
  expect(a.user.role).toBe('admin');
});
test('first account over HTTP is answered with the admin role', async () => {
  await start();
  const res = await signUpHttp('a@x.de');
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true });
  const session = await GET(authRequest('/get-session', { headers: cookieHeaders(res.headers) }));
  expect((await session.json()).user.role).toBe('admin');
});
test('second account is refused while registration is closed', async () => {
  await start();
  await signUp('a@x.de');
  await expect(signUp('b@x.de')).rejects.toMatchObject({ statusCode: 403, body: { code: 'REGISTRATION_CLOSED' } });
});
test('concurrent sign-ups on an empty closed instance: one admin, one refused', async () => {
  const rt = await start();
  const r = await Promise.all([signUpHttp('a@x.de'), signUpHttp('b@x.de')]);
  expect(r.map(x => x.status).sort()).toEqual([200, 403]);
  expect((await r.find(x => x.status === 403)!.json()).code).toBe('REGISTRATION_CLOSED');
  expect(countUsers(rt.db)).toBe(1);
  expect(countRole(rt.db, 'admin')).toBe(1);
});
test('concurrent sign-ups at the hourly limit: exactly limit accounts', async () => {
  const rt = await start({ REGISTRATION_OPEN: 'true', SIGNUP_LIMIT_PER_HOUR: '2' });
  const r = await Promise.all(['a', 'b', 'c', 'd'].map(n => signUpHttp(`${n}@x.de`)));
  expect(r.map(x => x.status).sort()).toEqual([200, 200, 429, 429]);
  for (const res of r.filter(x => x.status === 429)) expect((await res.json()).code).toBe('SIGNUP_LIMIT');
  expect(countUsers(rt.db)).toBe(2);
  expect(countRole(rt.db, 'admin')).toBe(1);
});
// #105: Geschlossen und volle Stundengrenze weist die Registrierung vor dem Abschnitt ab; das Passwort wird dann nie gehasht.
afterEach(() => { vi.restoreAllMocks(); });
test('sign-ups over the hourly limit or while closed never hash a password, on both ways', async () => {
  const rt = await start({ REGISTRATION_OPEN: 'true', SIGNUP_LIMIT_PER_HOUR: '1' });
  const a = await signUp('a@x.de');
  const hash = vi.spyOn((await rt.auth.$context).password, 'hash');
  const server = Array.from({ length: 25 }, (_, i) => signUp(`s${i}@x.de`).then(() => 200, (e: { body?: { code?: string } }) => e.body?.code));
  const http = Array.from({ length: 25 }, (_, i) => signUpHttp(`h${i}@x.de`).then(async res => [res.status, (await res.json()).code]));
  expect(new Set(await Promise.all(server))).toEqual(new Set(['SIGNUP_LIMIT']));
  expect(await Promise.all(http)).toEqual(Array(25).fill([429, 'SIGNUP_LIMIT']));
  await setRegistrationOpen(ctxOf(a.user), false);
  await expect(signUp('closed@x.de')).rejects.toMatchObject({ body: { code: 'REGISTRATION_CLOSED' } });
  const closed = await signUpHttp('closed@x.de');
  expect([closed.status, (await closed.json()).code]).toEqual([403, 'REGISTRATION_CLOSED']);
  expect(hash).not.toHaveBeenCalled();
  expect(countUsers(rt.db)).toBe(1);
});
test('at most 20 sign-ups wait for the section; more are refused like a full hour', async () => {
  const rt = await start({ REGISTRATION_OPEN: 'true', SIGNUP_LIMIT_PER_HOUR: '100' });
  await signUp('first@x.de');
  const gate = barrier();
  const inside = withCritical(async () => { await gate.wait(); });
  const waiting = Array.from({ length: 20 }, (_, i) => signUp(`w${i}@x.de`));
  await expect(signUp('over@x.de')).rejects.toMatchObject({ body: { code: 'SIGNUP_LIMIT' } });
  const over = await signUpHttp('over@x.de');
  expect([over.status, (await over.json()).code]).toEqual([429, 'SIGNUP_LIMIT']);
  gate.open(); await inside; await Promise.all(waiting);
  expect(countUsers(rt.db)).toBe(21);
  // Danach ist wieder Platz.
  await signUp('later@x.de');
});
test('failure while creating the credential leaves no half account (server path)', async () => {
  const rt = await start();
  failAccountInsert(rt);
  await expect(signUp('a@x.de')).rejects.toThrow();
  expect(countUsers(rt.db)).toBe(0);
  rt.db.run(sql`DROP TRIGGER fail_account`);
  expect((await signUp('a@x.de')).user.role).toBe('admin');
});
test('failure answered as HTTP response is also compensated (route path)', async () => {
  const rt = await start();
  failAccountInsert(rt);
  const res = await signUpHttp('a@x.de');
  expect(res.status).toBeGreaterThanOrEqual(400);
  expect(countUsers(rt.db)).toBe(0);
});
test('process killed between user and credential is cleaned up on next start', async () => {
  const dir = tmp();
  expect(await runKillDuringSignUp(dir)).toEqual([null, 'SIGKILL']);
  const before = await openDatabase(dir);
  expect([countUsers(before), before.get(sql`SELECT count(*) AS n FROM account`)]).toEqual([1, { n: 0 }]);
  await closeDatabase(before);
  cleanup(stopRuntime);
  const rt = await startRuntime({ DATA_DIR: dir, MIGRATIONS_DIR: 'drizzle' });
  expect(countUsers(rt.db)).toBe(0);
  expect((await signUp('a@x.de')).user.role).toBe('admin');
});
test('a failed sign-up in the same section does not remove an account created before it', async () => {
  const rt = await start({ REGISTRATION_OPEN: 'true' });
  await withCritical(async () => {
    expect((await signUp('a@x.de')).user.role).toBe('admin');
    await expect(signUp('a@x.de')).resolves.toMatchObject({ token: null });
  });
  expect(countUsers(rt.db)).toBe(1);
  expect(countRole(rt.db, 'admin')).toBe(1);
});
test('a direct sign-up outside the section is refused even while another sign-up waits inside', async () => {
  const rt = await start();
  const gate = barrier();
  const inside = withCritical(async () => { await gate.wait(); });
  await expect(rt.auth.api.signUpEmail({ body: validBody('x@x.de') })).rejects.toMatchObject({ body: { code: 'FORBIDDEN' } });
  gate.open();
  await inside;
  await expect(rt.auth.api.signUpEmail({ body: validBody('x@x.de') })).rejects.toMatchObject({ body: { code: 'FORBIDDEN' } });
  expect(countUsers(rt.db)).toBe(0);
});
test('admin opens registration; next account is user', async () => {
  await start();
  const a = await signUp('a@x.de');
  await setRegistrationOpen(ctxOf(a.user), true);
  expect((await signUp('b@x.de')).user.role).toBe('user');
});
test('non-admin cannot change registration or roles', async () => {
  await start({ REGISTRATION_OPEN: 'true' });
  await signUp('a@x.de');
  const user = ctxOf((await signUp('b@x.de')).user);
  await expect(setRegistrationOpen(user, true)).rejects.toMatchObject({ body: { code: 'FORBIDDEN' } });
  await expect(setRole(user, user.userId, 'admin')).rejects.toMatchObject({ body: { code: 'FORBIDDEN' } });
  await expect(listUsers(user)).rejects.toMatchObject({ body: { code: 'FORBIDDEN' } });
});
test('a stale admin context is not trusted after demotion', async () => {
  const rt = await start();
  const [a1, a2] = await admins(rt);
  await setRole(a1, a2.userId, 'user');
  await expect(setRole(a2, a2.userId, 'admin')).rejects.toMatchObject({ body: { code: 'FORBIDDEN' } });
});
test('admin lists users with role', async () => {
  await start({ REGISTRATION_OPEN: 'true' });
  const a = await signUp('a@x.de');
  await signUp('b@x.de');
  expect((await listUsers(ctxOf(a.user))).map(u => [u.email, u.role])).toEqual([['a@x.de', 'admin'], ['b@x.de', 'user']]);
});
test('last admin cannot be demoted', async () => {
  await start();
  const a = ctxOf((await signUp('a@x.de')).user);
  await expect(setRole(a, a.userId, 'user')).rejects.toMatchObject({ statusCode: 409, body: { code: 'LAST_ADMIN' } });
});
test('two admins demoting each other concurrently leave one admin', async () => {
  const rt = await start();
  const [a1, a2] = await admins(rt);
  await Promise.allSettled([setRole(a1, a2.userId, 'user'), setRole(a2, a1.userId, 'user')]);
  expect(countRole(rt.db, 'admin')).toBe(1);
});
test('no auth endpoint changes roles', async () => {
  const rt = await start();
  const res = await signUpHttp('a@x.de');
  await res.json();
  const admin = rt.db.$client.prepare("SELECT id FROM user WHERE role = 'admin'").get() as { id: string };
  await setRegistrationOpen({ userId: admin.id, role: 'admin' }, true);
  const b = await signUpHttp('b@x.de');
  const headers = cookieHeaders(b.headers);
  // #104: `update-user` ist über HTTP abgeschaltet; `auth.test.ts` prüft die Rolle über `auth.api.updateUser`.
  const update = await POST(authRequest('/update-user', { body: { role: 'admin' }, headers }));
  expect(update.status).toBe(404);
  expect(countRole(rt.db, 'admin')).toBe(1);
  expect((await GET(authRequest('/admin/list-users', { headers }))).status).toBe(404);
  expect((await POST(authRequest('/admin/set-role', { body: { userId: 'x', role: 'admin' }, headers }))).status).toBe(404);
  expect((await POST(authRequest('/delete-user', { body: {}, headers }))).status).toBe(404);
});

// TCG-1: Die geschlossene Registrierung verrät nicht, ob eine Adresse ein Konto hat; geprüft wird vor Better Auths Suche nach der Adresse.
test('closed registration answers the same for a known and an unknown address, over HTTP and on the server path', async () => {
  await start();
  await signUp('a@x.de');
  const known = await signUpHttp('a@x.de'); const unknown = await signUpHttp('b@x.de');
  expect([known.status, unknown.status]).toEqual([403, 403]);
  const body = await known.json();
  expect(body.code).toBe('REGISTRATION_CLOSED');
  expect(await unknown.json()).toEqual(body);
  await expect(signUp('a@x.de')).rejects.toMatchObject({ statusCode: 403, body: { code: 'REGISTRATION_CLOSED' } });
  await expect(signUp('b@x.de')).rejects.toMatchObject({ statusCode: 403, body: { code: 'REGISTRATION_CLOSED' } });
});
test('closed registration is refused before the body is validated', async () => {
  await start();
  await signUp('a@x.de');
  const res = await POST(authRequest('/sign-up/email', { body: { email: 'a@x.de', password: 'x' } }));
  expect(res.status).toBe(403);
  expect((await res.json()).code).toBe('REGISTRATION_CLOSED');
});
test('with open registration a known address gets the fixed answer', async () => {
  await start({ REGISTRATION_OPEN: 'true' });
  await signUp('a@x.de');
  expect(await (await signUpHttp('a@x.de')).json()).toEqual({ ok: true });
});

test('account cap closes the public form and both signup paths, including unverified accounts', async () => {
  await start({ REGISTRATION_OPEN: 'true' });
  const a = await signUp('a@x.de');
  await setRegistrationLimit(ctxOf(a.user), 2);
  await signUp('b@x.de');
  expect(await registrationState()).toEqual({ open: false, firstAccount: false });
  await expect(signUp('c@x.de')).rejects.toMatchObject({ body: { code: 'REGISTRATION_CLOSED' } });
  expect((await signUpHttp('d@x.de')).status).toBe(403);
  await setRegistrationLimit(ctxOf(a.user), null);
  expect((await registrationState()).open).toBe(true);
});
test('two simultaneous signups at the cap admit only one', async () => {
  const rt = await start({ REGISTRATION_OPEN: 'true' });
  const a = await signUp('a@x.de');
  await setRegistrationLimit(ctxOf(a.user), 2);
  const results = await Promise.allSettled([signUp('b@x.de'), signUp('c@x.de')]);
  expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
  expect(countUsers(rt.db)).toBe(2);
});
test('first account ignores a stored cap; only an admin can set a valid cap', async () => {
  const rt = await start({ REGISTRATION_OPEN: 'true' });
  rt.db.$client.prepare("INSERT INTO instance_meta (key, value) VALUES ('registration_limit', '0')").run();
  const a = await signUp('a@x.de');
  expect(a.user.role).toBe('admin');
  for (const limit of [0, -1, 1.5, NaN]) await expect(setRegistrationLimit(ctxOf(a.user), limit)).rejects.toBeDefined();
  await setRegistrationLimit(ctxOf(a.user), null);
  const b = await signUp('b@x.de');
  await expect(setRegistrationLimit(ctxOf(b.user), 200)).rejects.toBeDefined();
});

// Spec Erster Start §2: Auf leerer Instanz braucht jeder öffentliche Weg den Einrichtungscode; geprüft im Abschnitt, verbraucht nach Erfolg.
test('public server way on an empty instance: without or with a wrong code refused, with the code one admin and no file', async () => {
  const rt = await start();
  const code = codeOf(rt);
  await expect(signUpPublic('a@x.de')).rejects.toMatchObject(invalidCode);
  await expect(signUpPublic('a@x.de', 'AAAA-AAAA-AAAA')).rejects.toMatchObject(invalidCode);
  expect(countUsers(rt.db)).toBe(0);
  const a = await signUpPublic('a@x.de', code.toLowerCase().replaceAll('-', ' '));
  expect(a.user.role).toBe('admin');
  expect(existsSync(setupCodePath(rt.config))).toBe(false);
});
test('HTTP on an empty instance: the header X-Setup-Code is required', async () => {
  const rt = await start();
  const code = codeOf(rt);
  for (const headers of [new Headers(), new Headers({ 'x-setup-code': 'AAAA-AAAA-AAAA' })]) {
    const res = await signUpHttp('a@x.de', headers);
    expect([res.status, (await res.json()).code]).toEqual([403, 'SETUP_CODE_INVALID']);
  }
  expect(countUsers(rt.db)).toBe(0);
  const res = await signUpHttp('a@x.de', new Headers({ 'x-setup-code': code }));
  expect(res.status).toBe(200);
  const session = await GET(authRequest('/get-session', { headers: cookieHeaders(res.headers) }));
  expect((await session.json()).user.role).toBe('admin');
  expect(existsSync(setupCodePath(rt.config))).toBe(false);
});
test('a wrong code is refused before the password is hashed, on both public ways', async () => {
  const rt = await start();
  const hash = vi.spyOn((await rt.auth.$context).password, 'hash');
  await expect(signUpPublic('a@x.de', 'wrong')).rejects.toMatchObject(invalidCode);
  expect((await signUpHttp('a@x.de', new Headers())).status).toBe(403);
  expect(hash).not.toHaveBeenCalled();
});
test('the binding check is in the section: a file removed while waiting refuses the sign-up', async () => {
  const rt = await start();
  const code = codeOf(rt);
  const gate = barrier();
  const inside = withCritical(async () => { await gate.wait(); });
  const waiting = signUpPublic('a@x.de', code).then(() => 'created', (e: { body?: { code?: string } }) => e.body?.code);
  await new Promise(resolve => setTimeout(resolve, 20));
  rmSync(setupCodePath(rt.config));
  gate.open(); await inside;
  expect(await waiting).toBe('SETUP_CODE_INVALID');
  expect(countUsers(rt.db)).toBe(0);
});
test('a missing file on an empty instance is SETUP_CODE_INVALID; a restart creates a new one', async () => {
  const dir = tmp();
  const rt = await start({}, dir);
  rmSync(setupCodePath(rt.config));
  await expect(signUpPublic('a@x.de', 'AAAA-AAAA-AAAA')).rejects.toMatchObject(invalidCode);
  await stopRuntime();
  const again = await start({}, dir);
  expect((await signUpPublic('a@x.de', codeOf(again))).user.role).toBe('admin');
});
test('two simultaneous public sign-ups with the valid code: exactly one admin', async () => {
  const rt = await start();
  const code = codeOf(rt);
  const headers = new Headers({ 'x-setup-code': code });
  const r = await Promise.all([signUpHttp('a@x.de', headers), signUpHttp('b@x.de', headers), signUpPublic('c@x.de', code).then(() => 200, () => 403)]);
  expect(r.map(x => (typeof x === 'number' ? x : x.status)).sort()).toEqual([200, 403, 403]);
  expect(countUsers(rt.db)).toBe(1);
  expect(countRole(rt.db, 'admin')).toBe(1);
});
test('internal ways need no code; a second account needs none either', async () => {
  const rt = await start({ REGISTRATION_OPEN: 'true' });
  expect((await signUp('a@x.de')).user.role).toBe('admin');
  expect(existsSync(setupCodePath(rt.config))).toBe(false);
  expect((await signUpPublic('b@x.de')).user.role).toBe('user');
  expect((await signUpHttp('c@x.de', new Headers())).status).toBe(200);
  expect(countUsers(rt.db)).toBe(3);
});
test('a failure after the hook after keeps the code valid and the instance empty (server way)', async () => {
  const rt = await start();
  const code = codeOf(rt);
  failAccountInsert(rt);
  await expect(signUpPublic('a@x.de', code)).rejects.toThrow();
  expect(countUsers(rt.db)).toBe(0);
  expect(readSetupCode(rt.config)).toBe(code);
  rt.db.run(sql`DROP TRIGGER fail_account`);
  expect((await signUpPublic('a@x.de', code)).user.role).toBe('admin');
  expect(existsSync(setupCodePath(rt.config))).toBe(false);
});
test('a failure after the hook after keeps the code valid and the instance empty (HTTP way)', async () => {
  const rt = await start();
  const code = codeOf(rt);
  failAccountInsert(rt);
  const res = await signUpHttp('a@x.de', new Headers({ 'x-setup-code': code }));
  expect(res.status).toBeGreaterThanOrEqual(400);
  expect(countUsers(rt.db)).toBe(0);
  expect(readSetupCode(rt.config)).toBe(code);
  rt.db.run(sql`DROP TRIGGER fail_account`);
  expect((await signUpHttp('a@x.de', new Headers({ 'x-setup-code': code }))).status).toBe(200);
  expect(existsSync(setupCodePath(rt.config))).toBe(false);
});
// Gegenlesen PR #151: Wird die Datei nach der Vorprüfung der Middleware ungültig (während des Hashens), verweigert der Hook `user.create.before`;
// Better Auth antwortet darauf mit einer Schein-Registrierung ohne Konto. Beide öffentlichen Wege melden dann SETUP_CODE_INVALID statt Erfolg.
async function tamperWhileHashing(rt: Runtime, tamper: () => void) {
  const context = await rt.auth.$context;
  const original = context.password.hash;
  return vi.spyOn(context.password, 'hash').mockImplementation(async password => { tamper(); return original(password); });
}
const tampers: [string, (rt: Runtime) => void][] = [
  ['removed', rt => rmSync(setupCodePath(rt.config))],
  ['corrupted', rt => writeFileSync(setupCodePath(rt.config), 'kaputt\n')],
];
test.each(tampers)('a code file %s while hashing is SETUP_CODE_INVALID on the server way, no account', async (_, tamper) => {
  const rt = await start();
  const code = codeOf(rt);
  const hash = await tamperWhileHashing(rt, () => tamper(rt));
  await expect(signUpPublic('a@x.de', code)).rejects.toMatchObject(invalidCode);
  expect(hash).toHaveBeenCalled();
  expect(countUsers(rt.db)).toBe(0);
});
test.each(tampers)('a code file %s while hashing is SETUP_CODE_INVALID over HTTP, no account and no cookie', async (_, tamper) => {
  const rt = await start();
  const code = codeOf(rt);
  const hash = await tamperWhileHashing(rt, () => tamper(rt));
  const res = await signUpHttp('a@x.de', new Headers({ 'x-setup-code': code }));
  expect([res.status, (await res.json()).code]).toEqual([403, 'SETUP_CODE_INVALID']);
  expect(res.headers.getSetCookie()).toEqual([]);
  expect(hash).toHaveBeenCalled();
  expect(countUsers(rt.db)).toBe(0);
});
