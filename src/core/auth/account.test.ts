import { signUpConfirmed as signUpServer } from '../../../tests/helpers/auth';
import { sql } from 'drizzle-orm';
import { seedCollectionUserRows } from '../../../tests/helpers/collection';
import { expect, test } from 'vitest';
import { cookieHeaders, countRole, startTestRuntime, TEST_PASSWORD, validBody } from '../../../tests/helpers/auth';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { userTables, type UserTable } from '../userdata/registry';
import type { Runtime } from '../runtime';
import { accountByEmail, deleteAccount } from './account';
import { deleteUserAsAdmin, setRole } from './admin';
import { requireUser } from './context';
import { signInServer } from './policy';
import type { UserContext } from './types';

const tmp = useTmpDir();
const cleanup = useCleanup();
const start = () => startTestRuntime({ dir: tmp(), env: { REGISTRATION_OPEN: 'true' }, cleanup });

async function signUpAndSignIn(rt: Runtime, email: string) {
  const { user } = await signUpServer(validBody(email));
  const { headers } = await signInServer({ email, password: TEST_PASSWORD });
  return { id: user.id, ctx: { userId: user.id, role: user.role } as UserContext, headers: cookieHeaders(headers) };
}
// Offener Reset-Vorgang genau so, wie Better Auth ihn bei request-password-reset anlegt.
async function requestReset(rt: Runtime, userId: string) {
  seedCollectionUserRows(rt.db, userId);
  rt.db.$client.prepare('INSERT INTO passkey (id,user_id,public_key,credential_id,counter,device_type,backed_up) VALUES (?,?,?,?,0,?,0)').run(`key-${userId}`, userId, 'synthetic', `credential-${userId}`, 'singleDevice');
  const ctx = await rt.auth.$context;
  await ctx.internalAdapter.createVerificationValue({ value: userId, identifier: `reset-password:${userId}-token`, expiresAt: new Date(Date.now() + 3_600_000) });
}
function countUserRows(rt: Runtime, t: UserTable, userId: string): number {
  const column = 'column' in t.match ? t.match.column : 'value';
  return rt.db.get<{ n: number }>(sql`SELECT count(*) AS n FROM ${sql.identifier(t.table)} WHERE ${sql.identifier(column)} = ${userId}`).n;
}
async function twoAdmins(rt: Runtime) {
  const a1 = await signUpAndSignIn(rt, 'a1@x.de');
  const a2 = await signUpAndSignIn(rt, 'a2@x.de');
  await setRole(a1.ctx, a2.id, 'admin');
  expect(countRole(rt.db, 'admin')).toBe(2);
  return [a1.ctx, { userId: a2.id, role: 'admin' as const }] as const;
}

test('deleting an account removes every row of the user in every user table, including a pending reset', async () => {
  const rt = await start();
  await signUpAndSignIn(rt, 'admin@x.de');
  const u = await signUpAndSignIn(rt, 'u@x.de');
  await requestReset(rt, u.id);
  for (const t of userTables()) expect(countUserRows(rt, t, u.id), t.table).toBeGreaterThan(0);
  const { deletedRows } = await deleteAccount(u.ctx);
  for (const t of userTables()) expect(countUserRows(rt, t, u.id), t.table).toBe(0);
  expect(deletedRows).toMatchObject({ user: 1, account: 1, verification: 1 });
  // Freigegebene Ideen sind Instanzdaten und bleiben ohne Urheber stehen (Spec Umzug §4).
  expect(rt.db.get<{ n: number }>(sql`SELECT count(*) AS n FROM idea WHERE id = ${`idea-${u.id}`}`).n).toBe(1);
});
test('other users are untouched', async () => {
  const rt = await start();
  const other = await signUpAndSignIn(rt, 'admin@x.de');
  await requestReset(rt, other.id);
  const u = await signUpAndSignIn(rt, 'u@x.de');
  const before = userTables().map(t => countUserRows(rt, t, other.id));
  expect(before.every(n => n > 0)).toBe(true);
  await deleteAccount(u.ctx);
  expect(userTables().map(t => countUserRows(rt, t, other.id))).toEqual(before);
  expect(await requireUser(other.headers)).toEqual(other.ctx);
});
test('an open session on another device is invalid after deletion', async () => {
  const rt = await start();
  await signUpAndSignIn(rt, 'admin@x.de');
  const u = await signUpAndSignIn(rt, 'u@x.de');
  const { headers } = await signInServer({ email: 'u@x.de', password: TEST_PASSWORD });
  const secondDevice = cookieHeaders(headers);
  await deleteAccount(u.ctx);
  await expect(requireUser(secondDevice)).rejects.toMatchObject({ body: { code: 'UNAUTHORIZED' } });
  await expect(requireUser(u.headers)).rejects.toMatchObject({ body: { code: 'UNAUTHORIZED' } });
});
test('last admin cannot delete own account', async () => {
  const rt = await start();
  const admin = await signUpAndSignIn(rt, 'admin@x.de');
  await expect(deleteAccount(admin.ctx)).rejects.toMatchObject({ statusCode: 409, body: { code: 'LAST_ADMIN' } });
  await expect(deleteUserAsAdmin(admin.ctx, admin.id)).rejects.toMatchObject({ body: { code: 'ADMIN_DELETE_SELF' } });
  expect(countRole(rt.db, 'admin')).toBe(1);
});
test('admin deletes another account; a user cannot', async () => {
  const rt = await start();
  const admin = await signUpAndSignIn(rt, 'admin@x.de');
  const u = await signUpAndSignIn(rt, 'u@x.de');
  const v = await signUpAndSignIn(rt, 'v@x.de');
  await expect(deleteUserAsAdmin(u.ctx, v.id)).rejects.toMatchObject({ body: { code: 'FORBIDDEN' } });
  await deleteUserAsAdmin(admin.ctx, u.id);
  for (const t of userTables()) expect(countUserRows(rt, t, u.id), t.table).toBe(0);
  await expect(deleteUserAsAdmin(admin.ctx, u.id)).rejects.toMatchObject({ body: { code: 'USER_NOT_FOUND' } });
});
test('two admins deleting each other concurrently leave one admin', async () => {
  const rt = await start();
  const [a1, a2] = await twoAdmins(rt);
  await Promise.allSettled([deleteUserAsAdmin(a1, a2.userId), deleteUserAsAdmin(a2, a1.userId)]);
  expect(countRole(rt.db, 'admin')).toBe(1);
});
test('demote and delete at the same time leave one admin', async () => {
  const rt = await start();
  const [a1, a2] = await twoAdmins(rt);
  await Promise.allSettled([setRole(a1, a2.userId, 'user'), deleteAccount(a1)]);
  expect(countRole(rt.db, 'admin')).toBe(1);
});
test('failure mid-way leaves everything in place', async () => {
  const rt = await start();
  await signUpAndSignIn(rt, 'admin@x.de');
  const u = await signUpAndSignIn(rt, 'u@x.de');
  await requestReset(rt, u.id);
  const before = userTables().map(t => countUserRows(rt, t, u.id));
  rt.db.run(sql`CREATE TRIGGER fail_account_delete BEFORE DELETE ON account BEGIN SELECT RAISE(ABORT, 'simulated'); END`);
  await expect(deleteAccount(u.ctx)).rejects.toThrow(/simulated/);
  expect(userTables().map(t => countUserRows(rt, t, u.id))).toEqual(before);
  expect(await requireUser(u.headers)).toEqual(u.ctx);
});

// Betreiber-Befehle ohne Sitzung (Konto-Import) finden das Zielkonto über die Adresse, ohne Groß-/Kleinschreibung, mit Rolle laut Datenbank.
test('accountByEmail finds an account case-insensitively with its stored role', async () => {
  const rt = await start();
  const first = await signUpAndSignIn(rt, 'first@example.test');
  expect(accountByEmail(rt.db, 'First@Example.TEST')).toEqual({ id: first.id, role: 'admin' });
  expect(accountByEmail(rt.db, 'missing@example.test')).toBeNull();
});

// Gegenlesen PR #98 (Codex, medium): das eigene Konto löscht man nur über die Einstellungen mit Passwort, nie über die Verwaltung.
test('an admin cannot delete the own account through the admin way, even with another admin', async () => {
  const rt = await start();
  const [a1] = await twoAdmins(rt);
  await expect(deleteUserAsAdmin(a1, a1.userId)).rejects.toMatchObject({ statusCode: 400, body: { code: 'ADMIN_DELETE_SELF' } });
  expect(countRole(rt.db, 'admin')).toBe(2);
});
