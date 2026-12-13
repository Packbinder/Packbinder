import { expect, test } from 'vitest';
import { fakeResend, startTestRuntime, validBody } from '../../../tests/helpers/auth';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { signUpServer } from './policy';
import { confirmEmail } from './email-verification';
import { deleteUserRows } from './account';
const tmp = useTmpDir(); const cleanup = useCleanup();
async function setup() {
  const mail = fakeResend();
  const rt = await startTestRuntime({ dir: tmp(), cleanup, fetch: mail.fetch, env: { REGISTRATION_OPEN: 'true' } });
  await signUpServer(validBody('admin@example.test'));
  const member = await signUpServer(validBody('member@example.test'));
  const token = new URL(mail.mails[0].text.match(/https?:\/\/\S+/)![0]).searchParams.get('token')!;
  return { rt, token, member };
}
test('confirmation consumes its token once, does not create a session', async () => {
  const { rt, token, member } = await setup();
  expect(confirmEmail(rt.db, token)).toBe(true);
  expect(confirmEmail(rt.db, token)).toBe(false);
  expect(rt.db.$client.prepare('SELECT email_verified FROM user WHERE id = ?').get(member.user.id)).toEqual({ email_verified: 1 });
  expect(rt.db.$client.prepare('SELECT * FROM session').all()).toEqual([]);
});
test('expired and invalid tokens never confirm an address', async () => {
  const { rt, token } = await setup();
  rt.db.$client.prepare('UPDATE verification SET expires_at = ?').run(Date.now() - 1);
  expect(confirmEmail(rt.db, token)).toBe(false);
  expect(confirmEmail(rt.db, 'invalid')).toBe(false);
  expect(rt.db.$client.prepare('SELECT email_verified FROM user WHERE email = ?').get('member@example.test')).toEqual({ email_verified: 0 });
});
test('old token cannot confirm a recreated account with the same email', async () => {
  const { rt, token, member } = await setup();
  rt.db.$client.transaction(() => deleteUserRows(rt.db, member.user.id)).immediate();
  const next = await signUpServer(validBody('member@example.test'));
  expect(next.user.id).not.toBe(member.user.id);
  expect(confirmEmail(rt.db, token)).toBe(false);
  expect(rt.db.$client.prepare('SELECT email_verified FROM user WHERE id = ?').get(next.user.id)).toEqual({ email_verified: 0 });
});
