import { signUpConfirmed as signUpServer } from '../../../tests/helpers/auth';
import { expect, test } from 'vitest';
import { cookieHeaders, startTestRuntime, TEST_PASSWORD, validBody } from '../../../tests/helpers/auth';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { requireAdmin, requireUser } from './context';
import { setRegistrationOpen, signInServer } from './policy';

const tmp = useTmpDir();
const cleanup = useCleanup();

async function signedIn(email: string) {
  const { user } = await signUpServer(validBody(email));
  const { headers } = await signInServer({ email, password: TEST_PASSWORD });
  return { user, headers: cookieHeaders(headers) };
}

test('requireUser without a session is UNAUTHORIZED', async () => {
  await startTestRuntime({ dir: tmp(), cleanup });
  await expect(requireUser(new Headers())).rejects.toMatchObject({ statusCode: 401, body: { code: 'UNAUTHORIZED' } });
});
test('requireUser with a session returns user id and role; requireAdmin refuses a user', async () => {
  await startTestRuntime({ dir: tmp(), cleanup });
  const admin = await signedIn('a@x.de');
  expect(await requireUser(admin.headers)).toEqual({ userId: admin.user.id, role: 'admin' });
  expect(await requireAdmin(admin.headers)).toEqual({ userId: admin.user.id, role: 'admin' });
  await setRegistrationOpen({ userId: admin.user.id, role: 'admin' }, true);
  const user = await signedIn('b@x.de');
  expect(await requireUser(user.headers)).toEqual({ userId: user.user.id, role: 'user' });
  await expect(requireAdmin(user.headers)).rejects.toMatchObject({ statusCode: 403, body: { code: 'FORBIDDEN' } });
});
