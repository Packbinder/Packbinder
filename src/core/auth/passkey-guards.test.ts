import { expect, test } from 'vitest';
import { startTestRuntime } from '../../../tests/helpers/auth';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
const tmp = useTmpDir(); const cleanup = useCleanup();
test('passkey authentication cannot create sessions outside the section', async () => {
  const rt = await startTestRuntime({ dir: tmp(), cleanup });
  await expect(rt.auth.api.verifyPasskeyAuthentication({ headers: new Headers(), body: { response: {} as never } })).rejects.toMatchObject({ body: { code: 'FORBIDDEN' } });
});

test('only the intended endpoints depend on freshSessionMiddleware', async () => {
  const { freshSessionMiddleware } = await import('better-auth/api');
  const rt = await startTestRuntime({ dir: tmp(), cleanup });
  const paths = Object.values(rt.auth.api).filter(e => (e as { options?: { use?: unknown[] } }).options?.use?.includes(freshSessionMiddleware))
    .map(e => (e as { path?: string }).path).sort();
  expect(paths).toEqual(['/list-sessions', '/passkey/generate-register-options', '/passkey/verify-registration', '/unlink-account']);
});
