import { signUpConfirmed as signUpServer } from '../../../tests/helpers/auth';
import { expect, test } from 'vitest';
import { POST } from '../../app/api/auth/[...all]/route';
import { authRequest, cookieHeaders, ctxOf, startTestRuntime, TEST_PASSWORD, validBody } from '../../../tests/helpers/auth';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { exportCollection } from '../exchange/export';
import { signInServer } from './policy';
import { accountProfile, updateAccountProfile } from './profile';

const tmp = useTmpDir();
const cleanup = useCleanup();
const code = (p: Promise<unknown>) => p.then(() => null, (e: { body?: { code?: string } }) => e.body?.code);

test('updateAccountProfile changes country and language of the own account only', async () => {
  await startTestRuntime({ dir: tmp(), env: { REGISTRATION_OPEN: 'true' }, cleanup });
  const a = ctxOf((await signUpServer(validBody('a@x.de'))).user);
  const b = ctxOf((await signUpServer(validBody('b@x.de'))).user);
  await updateAccountProfile(a, { country: 'AT', language: 'en' });
  expect(await accountProfile(a)).toEqual({ country: 'AT', language: 'en' });
  expect(await accountProfile(b)).toEqual({ country: 'DE', language: 'de' });
});
test('invalid values are refused with their codes', async () => {
  await startTestRuntime({ dir: tmp(), cleanup });
  const a = ctxOf((await signUpServer(validBody('a@x.de'))).user);
  expect(await code(updateAccountProfile(a, { country: 'XX', language: 'de' }))).toBe('INVALID_COUNTRY');
  expect(await code(updateAccountProfile(a, { country: 'DE', language: 'fr' }))).toBe('INVALID_LANGUAGE');
  expect(await code(updateAccountProfile({ userId: 'missing', role: 'user' }, { country: 'DE', language: 'de' }))).toBe('USER_NOT_FOUND');
  expect(await code(accountProfile({ userId: 'missing', role: 'user' }))).toBe('USER_NOT_FOUND');
});

// Codeprüfung 02.11.2026 (medium): der offene Better-Auth-Weg nimmt nur Namen, die auch der Export trägt (1–120 Zeichen).
test('the name over every Better Auth way stays within the export limit', async () => {
  const rt = await startTestRuntime({ dir: tmp(), cleanup, env: { REGISTRATION_OPEN: 'true' } });
  const { user } = await signUpServer(validBody('name@example.test'));
  const { headers } = await signInServer({ email: user.email, password: TEST_PASSWORD });
  // #104: `update-user` ist über HTTP abgeschaltet; der Hook greift weiter für `auth.api.updateUser`.
  expect((await POST(authRequest('/update-user', { body: { name: 'N' }, headers: cookieHeaders(headers) }))).status).toBe(404);
  const update = (name: string) => rt.auth.api.updateUser({ body: { name }, headers: cookieHeaders(headers) });
  await expect(update('N'.repeat(121))).rejects.toMatchObject({ body: { code: 'INVALID_NAME' } });
  await expect(update('   ')).rejects.toMatchObject({ body: { code: 'INVALID_NAME' } });
  await update('N'.repeat(120));
  expect(rt.db.$client.prepare('SELECT name FROM user WHERE id = ?').get(user.id)).toEqual({ name: 'N'.repeat(120) });
  expect(await exportCollection({ userId: user.id, role: 'admin' })).toMatchObject({ account: { name: 'N'.repeat(120) } });
  await expect(signUpServer(validBody('long@example.test', { name: 'L'.repeat(121) }))).rejects.toMatchObject({ body: { code: 'INVALID_NAME' } });
  // Gegenlesen PR #78: gespeichert wird der getrimmte Name, sonst trüge der Export 151 Zeichen.
  await update(`N${' '.repeat(150)}`);
  expect(rt.db.$client.prepare('SELECT name FROM user WHERE id = ?').get(user.id)).toEqual({ name: 'N' });
  expect(await exportCollection({ userId: user.id, role: 'admin' })).toMatchObject({ account: { name: 'N' } });
  const padded = await signUpServer(validBody('padded@example.test', { name: `  Padded${' '.repeat(130)}` }));
  expect(rt.db.$client.prepare('SELECT name FROM user WHERE id = ?').get(padded.user.id)).toEqual({ name: 'Padded' });
});
