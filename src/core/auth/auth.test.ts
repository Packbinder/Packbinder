import { signUpConfirmed as signUpServer } from '../../../tests/helpers/auth';
import { sql } from 'drizzle-orm';
import { beforeEach, expect, test } from 'vitest';
import { cookieHeaders, startTestRuntime, TEST_PASSWORD, validBody } from '../../../tests/helpers/auth';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import type { Runtime } from '../runtime';
import { signInServer } from './policy';

const tmp = useTmpDir();
const cleanup = useCleanup();
let rt: Runtime;
beforeEach(async () => { rt = await startTestRuntime({ dir: tmp(), env: { REGISTRATION_OPEN: 'true' }, cleanup }); });

type Signed = { id: string; headers: Headers };
async function signUp(overrides: Record<string, unknown> = {}): Promise<Signed> {
  const body: Record<string, unknown> = { ...validBody('a@x.de'), ...overrides };
  for (const key of Object.keys(body)) if (body[key] === undefined) delete body[key];
  const { user } = await signUpServer(body as never);
  const { headers } = await signInServer({ email: user.email, password: TEST_PASSWORD });
  return { id: user.id, headers: cookieHeaders(headers) };
}
function row(id: string) {
  return rt.db.get<{ role: string; country: string; locale: string; email: string }>(sql`SELECT role, country, locale, email FROM user WHERE id = ${id}`);
}
async function updateUserAs(u: Signed, body: Record<string, unknown>) {
  return rt.auth.api.updateUser({ body: body as never, headers: u.headers });
}

test('sign up with country and locale, then sign in', async () => {
  await signUpServer(validBody('a@x.de'));
  expect((await signInServer({ email: 'a@x.de', password: TEST_PASSWORD })).response.user.email).toBe('a@x.de');
});
test('country is required and must be a real ISO code', async () => {
  await expect(signUp({ country: undefined })).rejects.toMatchObject({ status: 'BAD_REQUEST' });
  await expect(signUp({ country: 'ZZ' })).rejects.toMatchObject({ status: 'BAD_REQUEST' });
});
test('locale must be de or en, and defaults to de', async () => {
  await expect(signUp({ locale: 'fr' })).rejects.toMatchObject({ status: 'BAD_REQUEST' });
  const u = await signUp({ email: 'd@x.de', locale: undefined });
  expect(row(u.id)?.locale).toBe('de');
});
test('role sent on sign-up is ignored, role on update is rejected', async () => {
  await signUp({ email: 'first@x.de' });
  // input:false mit defaultValue: Better Auth ersetzt den Wert still durch den Standard
  const second = await signUp({ email: 'c@x.de', role: 'admin' });
  expect(row(second.id)?.role).toBe('user');
  await expect(updateUserAs(second, { role: 'admin' })).rejects.toMatchObject({ status: 'BAD_REQUEST' });
  expect(row(second.id)?.role).toBe('user');
});
test('country and locale can be changed later, invalid values rejected', async () => {
  const u = await signUp();
  await updateUserAs(u, { country: 'AT', locale: 'en' });
  expect(row(u.id)).toMatchObject({ country: 'AT', locale: 'en' });
  await expect(updateUserAs(u, { country: 'ZZ' })).rejects.toMatchObject({ status: 'BAD_REQUEST' });
  await expect(updateUserAs(u, { locale: 'fr' })).rejects.toMatchObject({ status: 'BAD_REQUEST' });
  expect(row(u.id)).toMatchObject({ country: 'AT', locale: 'en' });
});
test('email is unique regardless of case', async () => {
  const u = await signUp({ email: 'B@x.de' });
  expect(row(u.id)?.email).toBe('b@x.de');
  await expect(signUp({ email: 'b@X.de' })).rejects.toMatchObject({ status: 'UNPROCESSABLE_ENTITY' });
});
test('sign out ends the session', async () => {
  const u = await signUp();
  expect(await rt.auth.api.getSession({ headers: u.headers })).toMatchObject({ user: { id: u.id } });
  await rt.auth.api.signOut({ headers: u.headers });
  expect(await rt.auth.api.getSession({ headers: u.headers })).toBeNull();
});
