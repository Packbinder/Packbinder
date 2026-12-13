import { expect, test } from 'vitest';
import { startTestRuntime, validBody } from '../../../tests/helpers/auth';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { isRegistrationOpen, setRegistrationOpen, setRegistrationOpenSync, signUpServer } from './policy';
import { ctxOf } from '../../../tests/helpers/auth';
const tmp = useTmpDir(); const cleanup = useCleanup();
test('registration stays closed without mail and both setters refuse opening', async () => {
  const rt = await startTestRuntime({ dir: tmp(), cleanup, env: { REGISTRATION_OPEN: 'true', RESEND_API_KEY: '', MAIL_FROM: '' } });
  const a = await signUpServer(validBody('admin@example.test'));
  expect(await isRegistrationOpen(rt.db, rt.config)).toBe(false);
  expect(() => setRegistrationOpenSync(rt.db, true)).toThrow();
  await expect(setRegistrationOpen(ctxOf(a.user), true)).rejects.toMatchObject({ body: { code: 'MAIL_REQUIRED' } });
});
