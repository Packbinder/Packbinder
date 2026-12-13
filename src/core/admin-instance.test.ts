import { signUpConfirmed as signUpServer } from '../../tests/helpers/auth';
import { afterEach, expect, test, vi } from 'vitest';
import { randomBytes } from 'node:crypto';
import { fakeResend, mailEnv, startTestRuntime, TEST_RESEND_KEY, validBody } from '../../tests/helpers/auth';
import { fakeSmtp } from '../../tests/helpers/smtp';
import { useCleanup, useTmpDir } from '../../tests/helpers/tmp';
import { mailStatus, sendTestMail } from './auth/admin';

import type { UserContext } from './auth/types';
import { catalogGame } from './db/schema/catalog';
import { jobRun } from './db/schema/jobs';
import { priceFetch } from './db/schema/pricing';
import { adminJobLog } from './jobs/admin-log';
import { legalTexts, setLegalTexts } from './settings';

// Plan M5 C2: Mail-Zugang (nur Anzeige und Testmail), Impressum/Datenschutz als Text, Job-Protokoll.
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => { vi.useRealTimers(); });
async function setup(env: Record<string, string> = {}, status = 200) {
  const resend = fakeResend(status);
  const rt = await startTestRuntime({ dir: tmp(), env: { REGISTRATION_OPEN: 'true', ...env }, fetch: resend.fetch, cleanup });
  const admin = await signUpServer(validBody('admin@example.test', { locale: 'en' }));
  const user = await signUpServer(validBody('user@example.test'));
  resend.mails.splice(0); resend.calls.splice(0);
  return { rt, resend, admin: { userId: admin.user.id, role: 'admin' } as UserContext, user: { userId: user.user.id, role: 'user' } as UserContext };
}

test('mail status says only whether a key is set; the test mail goes to the admin in the account language', async () => {
  const { resend, admin, user } = await setup(mailEnv());
  expect(mailStatus()).toEqual({ transport: 'resend', server: null });
  expect(JSON.stringify(mailStatus())).not.toContain(TEST_RESEND_KEY);
  await sendTestMail(admin);
  expect(resend.mails).toEqual([expect.objectContaining({ to: ['admin@example.test'], subject: 'Packbinder: test email' })]);
  expect(resend.mails[0].text).not.toContain(TEST_RESEND_KEY);
  await expect(sendTestMail(user)).rejects.toMatchObject({ body: { code: 'FORBIDDEN' } });
  await expect(sendTestMail({ ...user, role: 'admin' })).rejects.toMatchObject({ body: { code: 'FORBIDDEN' } });
  expect(resend.mails).toHaveLength(1);
});
test('without a key there is no test mail; a failed send is MAIL_FAILED without details', async () => {
  const off = await setup();
  off.rt.sendMail = null;
  expect(mailStatus()).toEqual({ transport: null, server: null });
  await expect(sendTestMail(off.admin)).rejects.toMatchObject({ body: { code: 'MAIL_NOT_CONFIGURED' } });
  expect(off.resend.calls).toEqual([]);
});
// Spec SMTP §2.3: der Status nennt Host und Port, nie Zugangsdaten; die Testmail geht über SMTP, eine Ablehnung ist MAIL_FAILED.
test('with SMTP the status names host and port without credentials and the test mail goes over SMTP', async () => {
  const pass = randomBytes(12).toString('hex');
  let refuse = false;
  const smtp = await fakeSmtp({ tls: 'plain', auth: { user: 'relay', pass }, onData: () => refuse ? { code: 550, message: 'nein' } : undefined });
  cleanup(smtp.close);
  const { admin, resend } = await setup({ RESEND_API_KEY: '', SMTP_URL: `smtp://relay:${pass}@127.0.0.1:${smtp.port}`, SMTP_INSECURE: 'true' });
  expect(mailStatus()).toEqual({ transport: 'smtp', server: `127.0.0.1:${smtp.port}` });
  expect(JSON.stringify(mailStatus())).not.toContain(pass);
  // Die Bestätigungsmail des zweiten Kontos geht ohne Warten raus (email-verification.ts); erst sie abwarten.
  for (let i = 0; i < 100 && smtp.mails.length < 1; i++) await new Promise(resolve => setTimeout(resolve, 20));
  smtp.mails.splice(0);
  await sendTestMail(admin);
  expect(smtp.mails).toEqual([expect.objectContaining({ to: ['admin@example.test'], subject: 'Packbinder: test email', user: 'relay' })]);
  expect(resend.calls).toEqual([]);
  refuse = true;
  const error = await sendTestMail(admin).catch(e => e as { body: { code: string } });
  expect(error).toMatchObject({ body: { code: 'MAIL_FAILED' } });
  expect(JSON.stringify(error)).not.toContain(pass);
});
test('a failed send is MAIL_FAILED without details', async () => {
  const failing = await setup(mailEnv(), 422);
  const error = await sendTestMail(failing.admin).catch(e => e as { body: { code: string; message: string } });
  expect(error).toMatchObject({ body: { code: 'MAIL_FAILED' } });
  expect(JSON.stringify(error)).not.toContain(TEST_RESEND_KEY);
});

test('imprint and privacy are plain text in German and English, readable by everyone, writable only by admins', async () => {
  const { admin, user } = await setup();
  expect(legalTexts()).toEqual({ imprint: { de: '', en: '' }, privacy: { de: '', en: '' } });
  const imprint = { de: 'Max Muster\r\nStraße 1\n\n<b>kein HTML</b>', en: 'Max Muster\nStreet 1' };
  await setLegalTexts(admin, { imprint, privacy: { de: 'Datenschutz', en: 'Privacy' } });
  expect(legalTexts()).toEqual({ imprint: { de: 'Max Muster\nStraße 1\n\n<b>kein HTML</b>', en: 'Max Muster\nStreet 1' }, privacy: { de: 'Datenschutz', en: 'Privacy' } });
  await expect(setLegalTexts(user, { imprint, privacy: imprint })).rejects.toMatchObject({ body: { code: 'FORBIDDEN' } });
  await expect(setLegalTexts({ ...user, role: 'admin' }, { imprint, privacy: imprint })).rejects.toMatchObject({ body: { code: 'FORBIDDEN' } });
  for (const bad of [{ de: 'x'.repeat(20001), en: '' }, { de: 1, en: '' }, { de: '' }]) {
    await expect(setLegalTexts(admin, { imprint: bad as never, privacy: { de: '', en: '' } })).rejects.toMatchObject({ body: { code: 'INVALID_TEXT' } });
  }
  expect(legalTexts().imprint.en).toBe('Max Muster\nStreet 1');
});

test('the job log lists job runs and price fetches of the last 30 days, newest first, with error codes but no raw messages', async () => {
  const { rt, admin, user } = await setup();
  const day = (offset: number) => new Date(Date.now() - offset * 86400000).toISOString();
  rt.db.insert(jobRun).values([
    { jobId: 'catalog-sync', startedAt: day(1), finishedAt: day(1), status: 'ok', message: JSON.stringify({ result: { secret: '/data/path' } }) },
    { jobId: 'price-sync', startedAt: day(2), finishedAt: day(2), status: 'error', message: JSON.stringify({ code: 'SOURCE_HTTP', message: 'HTTP 500 at https://internal.example.test' }) },
    { jobId: 'collection-snapshot', startedAt: day(40), finishedAt: day(40), status: 'ok', message: null },
  ]).run();
  rt.db.insert(priceFetch).values([
    { source: 'demo-source', gameId: 'demo-game', day: day(3).slice(0, 10), attemptedAt: day(3), status: 'error', error: 'raw failure text' },
    { source: 'demo-source', gameId: 'demo-game', day: day(45).slice(0, 10), attemptedAt: day(45), status: 'ok' },
  ]).run();
  const log = await adminJobLog(admin, { limit: 50 });
  expect(log.map(e => e.kind === 'job' ? e.jobId : `prices:${e.source}`)).toEqual(['catalog-sync', 'price-sync', 'prices:demo-source']);
  expect(log[1]).toMatchObject({ status: 'error', errorCode: 'SOURCE_HTTP' });
  expect(log[0]).toMatchObject({ status: 'ok', errorCode: null });
  expect(log[2]).toMatchObject({ kind: 'prices', gameId: 'demo-game', status: 'error' });
  expect(JSON.stringify(log)).not.toMatch(/internal\.example|raw failure|\/data\/path|message/);
  expect(await adminJobLog(admin, { limit: 1 })).toHaveLength(1);
  await expect(adminJobLog(user, { limit: 10 })).rejects.toMatchObject({ body: { code: 'FORBIDDEN' } });
  await expect(adminJobLog({ ...user, role: 'admin' }, { limit: 10 })).rejects.toMatchObject({ body: { code: 'FORBIDDEN' } });
});

test('job errors expose safe details and known games, never arbitrary stored messages', async () => {
  const { rt, admin } = await setup();
  const now = new Date().toISOString();
  const gameId = rt.db.select().from(catalogGame).get()!.id;
  rt.db.insert(jobRun).values([
    { jobId: 'catalog-sync', startedAt: now, status: 'error', message: JSON.stringify({ code: 'NOT_FOUND', message: 'Spiel nicht eingeschaltet oder unbekannt', gameId }) },
    { jobId: 'catalog-sync', startedAt: now, status: 'error', message: JSON.stringify({ code: 'NOT_FOUND', message: 'token=secret /home/private user-id', gameId: '/private' }) },
  ]).run();
  const log = await adminJobLog(admin, { limit: 5 });
  expect(log.find(e => e.kind === 'job' && e.gameId === gameId)).toMatchObject({ errorCode: 'NOT_FOUND', errorDetail: 'gameUnavailable' });
  expect(JSON.stringify(log)).not.toMatch(/secret|private|user-id/);
});
