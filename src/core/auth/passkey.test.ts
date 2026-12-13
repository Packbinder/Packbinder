import { signUpConfirmed as signUpServer } from '../../../tests/helpers/auth';
import { beforeEach, expect, test, vi } from 'vitest';
import { cookieHeaders, startTestRuntime, TEST_PASSWORD, validBody } from '../../../tests/helpers/auth';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { changePasswordServer, signInServer } from './policy';
import { passkeyRegistrationOptions, verifyPasskeySignIn, removePasskey, listOwnPasskeys, verifyOwnPasskey } from './passkey';
import { deleteUserRows } from './account';
import { setPasswordAsAdmin } from './admin';
import { resetSignInLimit } from './sign-in-limit';
import { passkeySignInOptions } from './passkey';
import { withCritical } from './critical';
import { cleanupAuth } from './cleanup';
import type { Runtime } from '../runtime';
const tmp = useTmpDir(); const cleanup = useCleanup();
let rt: Runtime; let id: string; let headers: Headers;
beforeEach(async () => {
  rt = await startTestRuntime({ dir: tmp(), cleanup, env: { REGISTRATION_OPEN: 'true' } });
  id = (await signUpServer(validBody('pass@x.de'))).user.id;
  headers = cookieHeaders((await signInServer({ email: 'pass@x.de', password: TEST_PASSWORD })).headers);
});
const ctx = () => ({ userId: id, role: 'admin' as const });
function seed(n = 1) {
  for (let i = 0; i < n; i++) rt.db.$client.prepare('INSERT INTO passkey(id,user_id,public_key,credential_id,counter,device_type,backed_up,name) VALUES (?,?,?,?,0,?,0,?)').run(`key-${i}`, id, 'public', `cred-${i}`, 'singleDevice', 'Test');
}
test('registration options are discoverable, require UV and remain available only through auth.api', async () => {
  const result = await passkeyRegistrationOptions(ctx(), headers, ' Laptop ');
  expect(result.authenticatorSelection).toMatchObject({ residentKey: 'required', userVerification: 'required' });
  expect(result.rp).toMatchObject({ id: 'localhost', name: 'Packbinder' });
});
test('stale sessions cannot add or delete a passkey', async () => {
  seed(); rt.db.$client.prepare('UPDATE session SET created_at = ?').run(Date.now() - 601_000);
  await expect(passkeyRegistrationOptions(ctx(), headers, 'Laptop')).rejects.toMatchObject({ body: { code: 'SESSION_NOT_FRESH' } });
  await expect(removePasskey(ctx(), headers, 'key-0')).rejects.toMatchObject({ body: { code: 'SESSION_NOT_FRESH' } });
});
test('ten passkeys is the maximum and names are bounded', async () => {
  await expect(passkeyRegistrationOptions(ctx(), headers, 'x'.repeat(65))).rejects.toMatchObject({ body: { code: 'INVALID_NAME' } });
  seed(10);
  await expect(passkeyRegistrationOptions(ctx(), headers, 'Laptop')).rejects.toMatchObject({ body: { code: 'PASSKEY_LIMIT' } });
});
test('an assertion without user verification is refused with a generic error', async () => {
  await expect(verifyPasskeySignIn(headers, { response: { authenticatorData: Buffer.alloc(37).toString('base64url') } })).rejects.toMatchObject({ body: { code: 'PASSKEY_FAILED' } });
});
test('listing returns only display fields, removal checks ownership', async () => {
  seed();
  expect(await listOwnPasskeys(ctx(), headers)).toEqual([expect.objectContaining({ id: 'key-0', name: 'Test', backedUp: false })]);
  expect(await listOwnPasskeys(ctx(), headers)).not.toEqual([expect.objectContaining({ publicKey: 'public' })]);
  await expect(removePasskey(ctx(), headers, 'foreign')).rejects.toMatchObject({ body: { code: 'PASSKEY_FAILED' } });
  await removePasskey(ctx(), headers, 'key-0');
  expect(await listOwnPasskeys(ctx(), headers)).toEqual([]);
});
test('deleting a user removes passkeys and JSON registration challenges, preserving unrelated and non-JSON values', () => {
  seed();
  const insert = rt.db.$client.prepare('INSERT INTO verification(id,identifier,value,expires_at) VALUES (?,?,?,?)');
  insert.run('own', 'own', JSON.stringify({ userData: { id } }), Date.now() + 100_000);
  insert.run('foreign', 'foreign', JSON.stringify({ userData: { id: 'someone' } }), Date.now() + 100_000);
  insert.run('plain', 'plain', 'not-json', Date.now() + 100_000);
  rt.db.$client.transaction(() => deleteUserRows(rt.db, id)).immediate();
  expect(rt.db.$client.prepare('SELECT * FROM passkey').all()).toEqual([]);
  expect(rt.db.$client.prepare('SELECT id FROM verification ORDER BY id').all()).toEqual([{ id: 'foreign' }, { id: 'plain' }]);
});
test('cleanup removes expired challenges and sessions, retaining valid rows', () => {
  const now = Date.now();
  rt.db.$client.prepare('UPDATE session SET expires_at = ? WHERE id = (SELECT id FROM session LIMIT 1)').run(now - 1);
  rt.db.$client.prepare('INSERT INTO verification(id,identifier,value,expires_at) VALUES (?,?,?,?)').run('old','old','x',now - 1);
  rt.db.$client.prepare('INSERT INTO verification(id,identifier,value,expires_at) VALUES (?,?,?,?)').run('valid','valid','x',now + 1);
  expect(cleanupAuth(rt.db, now)).toEqual({ sessions: 1, verifications: 1, users: 0 });
  expect(rt.db.$client.prepare('SELECT id FROM verification').all()).toEqual([{ id: 'valid' }]);
});

test('registration refuses missing UV and a session revoked after fetching options', async () => {
  const noUV = { response: { authenticatorData: Buffer.alloc(37).toString('base64url') } };
  await expect(verifyOwnPasskey(ctx(), headers, 'Laptop', noUV)).rejects.toMatchObject({ body: { code: 'PASSKEY_FAILED' } });
  await passkeyRegistrationOptions(ctx(), headers, 'Laptop');
  await setPasswordAsAdmin(ctx(), id, TEST_PASSWORD);
  await expect(verifyOwnPasskey(ctx(), headers, 'Laptop', noUV)).rejects.toMatchObject({ body: { code: 'UNAUTHORIZED' } });
});
test('own password changes retain keys; admin recovery deletes only this account’s keys atomically', async () => {
  seed(); const other = (await signUpServer(validBody('other@x.de'))).user.id;
  rt.db.$client.prepare('INSERT INTO passkey(id,user_id,public_key,credential_id,counter,device_type,backed_up) VALUES (?,?,?,?,0,?,0)').run('other',other,'public','other','singleDevice');
  await changePasswordServer(headers, { currentPassword: TEST_PASSWORD, newPassword: TEST_PASSWORD });
  expect(rt.db.$client.prepare('SELECT id FROM passkey ORDER BY id').all()).toEqual([{ id: 'key-0' }, { id: 'other' }]);
  rt.db.$client.exec("CREATE TRIGGER fail_key_delete BEFORE DELETE ON passkey BEGIN SELECT RAISE(ABORT, 'simulated'); END");
  const before = rt.db.$client.prepare('SELECT * FROM account').all();
  const sessions = rt.db.$client.prepare('SELECT * FROM session').all();
  await expect(setPasswordAsAdmin(ctx(), id, TEST_PASSWORD)).rejects.toThrow('simulated');
  expect(rt.db.$client.prepare('SELECT * FROM account').all()).toEqual(before);
  expect(rt.db.$client.prepare('SELECT * FROM session').all()).toEqual(sessions);
  rt.db.$client.exec('DROP TRIGGER fail_key_delete');
  await setPasswordAsAdmin(ctx(), id, TEST_PASSWORD);
  expect(rt.db.$client.prepare('SELECT id FROM passkey').all()).toEqual([{ id: 'other' }]);
});
test('password-reset token, password, sessions and keys roll back together on failure', async () => {
  seed(); const context = await rt.auth.$context;
  await context.internalAdapter.createVerificationValue({ identifier: 'reset-password:synthetic', value: id, expiresAt: new Date(Date.now() + 60_000) });
  const before = rt.db.$client.prepare('SELECT * FROM account').all();
  const sessions = rt.db.$client.prepare('SELECT * FROM session').all();
  rt.db.$client.exec("CREATE TRIGGER fail_key_delete BEFORE DELETE ON passkey BEGIN SELECT RAISE(ABORT, 'simulated'); END");
  await expect(withCritical(() => rt.auth.api.resetPassword({ body: { token: 'synthetic', newPassword: TEST_PASSWORD } }))).rejects.toThrow('simulated');
  expect(rt.db.$client.prepare('SELECT * FROM account').all()).toEqual(before);
  expect(rt.db.$client.prepare('SELECT * FROM session').all()).toEqual(sessions);
  expect(await context.internalAdapter.findVerificationValue('reset-password:synthetic')).toBeTruthy();
  rt.db.$client.exec('DROP TRIGGER fail_key_delete');
  await withCritical(() => rt.auth.api.resetPassword({ body: { token: 'synthetic', newPassword: TEST_PASSWORD } }));
  expect(rt.db.$client.prepare('SELECT * FROM passkey').all()).toEqual([]);
  expect(await context.internalAdapter.findVerificationValue('reset-password:synthetic')).toBeNull();
});
test('concurrent registrations starting at nine cannot exceed ten', async () => {
  seed(9); const bytes = Buffer.alloc(37); bytes[32] = 4;
  const response = { response: { authenticatorData: bytes.toString('base64url') } };
  // The cryptographic verifier is the boundary here: exercise the actual lock, fresh session and count around its write.
  const spy = vi.spyOn(rt.auth.api, 'verifyPasskeyRegistration').mockImplementation(async () => {
    await Promise.resolve();
    rt.db.$client.prepare('INSERT INTO passkey(id,user_id,public_key,credential_id,counter,device_type,backed_up) VALUES (?,?,?,?,0,?,0)').run('tenth',id,'public','tenth','singleDevice');
    return {} as never;
  });
  try {
    const results = await Promise.allSettled([verifyOwnPasskey(ctx(), headers, 'One', response), verifyOwnPasskey(ctx(), headers, 'Two', response)]);
    expect(results.map(r => r.status)).toEqual(['fulfilled', 'rejected']);
    expect((results[1] as PromiseRejectedResult).reason).toMatchObject({ body: { code: 'PASSKEY_LIMIT' } });
    expect((await listOwnPasskeys(ctx(), headers))).toHaveLength(10);
  } finally { spy.mockRestore(); }
});
test('options and failed assertions are limited per IP, even without an email', async () => {
  resetSignInLimit(); (await rt.auth.$context).rateLimit.enabled = true;
  try {
    for (let i = 0; i < 10; i++) await passkeySignInOptions(headers);
    await expect(passkeySignInOptions(headers)).rejects.toMatchObject({ body: { code: 'SIGN_IN_LIMIT' } });
    resetSignInLimit();
    for (let i = 0; i < 3; i++) await expect(verifyPasskeySignIn(headers, {})).rejects.toMatchObject({ body: { code: 'PASSKEY_FAILED' } });
    await expect(verifyPasskeySignIn(headers, {})).rejects.toMatchObject({ body: { code: 'SIGN_IN_LIMIT' } });
  } finally { resetSignInLimit(); }
});

test('the hourly options budget cannot be bypassed by waiting for each short window', async () => {
  resetSignInLimit(); (await rt.auth.$context).rateLimit.enabled = true;
  const base = Date.now(); vi.useFakeTimers({ toFake: ['Date'] });
  try {
    for (let round = 0; round < 6; round++) {
      vi.setSystemTime(base + round * 61_000);
      for (let i = 0; i < 10; i++) await passkeySignInOptions(headers);
    }
    vi.setSystemTime(base + 6 * 61_000);
    await expect(passkeySignInOptions(headers)).rejects.toMatchObject({ body: { code: 'SIGN_IN_LIMIT' } });
    vi.setSystemTime(base + 3_600_001);
    expect((await passkeySignInOptions(headers)).challenge).toBeTypeOf('string');
  } finally { vi.useRealTimers(); resetSignInLimit(); }
});
test('export excludes passkeys and every credential field', async () => {
  seed();
  rt.db.$client.prepare('UPDATE passkey SET name = ?, public_key = ?, credential_id = ?').run('PASSKEY-DISPLAY-SENTINEL', 'PASSKEY-PUBLIC-SENTINEL', 'PASSKEY-CREDENTIAL-SENTINEL');
  const { exportCollection } = await import('../exchange/export');
  const out = JSON.stringify(await exportCollection(ctx()));
  for (const value of ['PASSKEY-DISPLAY-SENTINEL', 'PASSKEY-PUBLIC-SENTINEL', 'PASSKEY-CREDENTIAL-SENTINEL']) expect(out).not.toContain(value);
});
test('the registered cleanup job removes expired sessions and records only counts', async () => {
  rt.db.$client.prepare('UPDATE session SET expires_at = ? WHERE id = (SELECT id FROM session LIMIT 1)').run(Date.now() - 1);
  expect(await rt.scheduler.runNow('auth-cleanup')).toEqual({ status: 'ok', result: { sessions: 1, verifications: 0, users: 0 } });
  expect((rt.db.$client.prepare('SELECT count(*) AS n FROM session').get() as { n: number }).n).toBe(0);
});

test('an assertion with UV for a removed credential creates no session and consumes a failed attempt', async () => {
  seed(); await removePasskey(ctx(), headers, 'key-0');
  const bytes = Buffer.alloc(37); bytes[32] = 4;
  const response = { id: 'cred-0', rawId: 'cred-0', type: 'public-key', response: { authenticatorData: bytes.toString('base64url'), clientDataJSON: '', signature: '', userHandle: null } };
  const before = rt.db.$client.prepare('SELECT id FROM session ORDER BY id').all();
  resetSignInLimit(); (await rt.auth.$context).rateLimit.enabled = true;
  const verifier = vi.spyOn(rt.auth.api, 'verifyPasskeyAuthentication');
  try {
    for (let i = 0; i < 3; i++) {
      const options = await rt.auth.api.generatePasskeyAuthenticationOptions({ returnHeaders: true });
      const anonymous = cookieHeaders(options.headers); anonymous.set('origin', 'http://localhost:3000');
      await expect(verifyPasskeySignIn(anonymous, response)).rejects.toMatchObject({ body: { code: 'PASSKEY_FAILED' } });
      await expect(verifier.mock.results[i].value).rejects.toMatchObject({ body: { code: 'PASSKEY_NOT_FOUND' } });
    }
    expect(verifier).toHaveBeenCalledTimes(3);
    await expect(verifyPasskeySignIn(new Headers(), response)).rejects.toMatchObject({ body: { code: 'SIGN_IN_LIMIT' } });
    expect(verifier).toHaveBeenCalledTimes(3);
    expect(rt.db.$client.prepare('SELECT id FROM session ORDER BY id').all()).toEqual(before);
  } finally { verifier.mockRestore(); resetSignInLimit(); }
});
