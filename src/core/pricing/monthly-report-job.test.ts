import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { fakeSmtp } from '../../../tests/helpers/smtp';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { user } from '../db/schema/auth';
import { collectionSnapshot } from '../db/schema/pricing';
import { monthlyReportToken, userPreference } from '../db/schema/themes';
import { createScheduler } from '../jobs/scheduler';
import { loadConfig } from '../config';
import { createMailer, MailError } from '../mail/mail';
import type { SendMail } from '../mail/types';
import { collectionConfig } from '../collection/rules';
import { calendarDay } from './day';
import { registerMonthlyReport, saveMonthlyReport, sendMonthlyReports } from './monthly-report';
import { writeMonthlyReportSetting } from './repo/monthly-report';
import { defaultReviewMonth } from './review';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());
type D = Awaited<ReturnType<typeof collectionDb>>;
const BASE = 'http://localhost:3000';
const NOW = new Date('2026-11-03T06:37:00Z');
type Sent = Parameters<SendMail>[0];

function stand(db: D['db'], userId: string, day: string, marketMinor: number) {
  db.insert(collectionSnapshot).values({ userId, day, gameId: 'demo-game', kind: 'card', pieces: 1, piecesWithoutValue: 0, costMinor: 100, costPieces: 1, purchaseFallbackMinor: 0,
    sources: { cardmarket: { market_minor: marketMinor, pieces: 1, purchase_minor: 100, pieces_without_purchase: 0 } }, priceDay: day, recordedAt: `${day}T22:53:00.000Z`, origin: 'job', timezone: 'UTC', hint: [] }).run();
}
function mailbox(fail: (mail: Sent) => unknown = () => undefined) {
  const sent: Sent[] = [];
  const send: SendMail = async mail => { const error = await fail(mail); if (error) throw error; sent.push(mail); };
  return { sent, send };
}
const run = (d: D, send: SendMail, now = NOW, extra: { timeoutMs?: number } = {}) =>
  sendMonthlyReports({ db: d.db, now, signal: new AbortController().signal, sendMail: send, baseUrl: BASE, timezone: 'UTC', pauseMs: 0, ...extra });
const last = (d: D, userId: string) => d.db.select({ last: userPreference.monthlyReportLast }).from(userPreference).where(eq(userPreference.userId, userId)).get()?.last;
const hashOf = (d: D, userId: string) => d.db.select({ hash: monthlyReportToken.tokenHash }).from(monthlyReportToken).where(eq(monthlyReportToken.userId, userId)).get()?.hash;
const tokenIn = (text: string) => /token=([A-Za-z0-9_-]{43})/.exec(text)?.[1];
const sha = (value: string) => createHash('sha256').update(value).digest('hex');
/** Bericht seit dem Vorvormonat eingeschaltet, also für Oktober fällig. */
const on = (d: D, userId: string, done = '2026-09') => writeMonthlyReportSetting({ userId, role: 'user', db: d.db }, { on: true, last: done });

// Spec Monatsbericht §4 Abnahme 1: nur eingeschaltet und mit bestätigter Adresse; der Link trägt einen Token, der nur als Hash gespeichert ist.
test('only accounts with the switch on and a confirmed address get the report of the previous month', async () => {
  const d = await collectionDb(tmp(), cleanup);
  for (const id of ['a', 'b', 'c']) stand(d.db, id, '2026-10-05', 1000);
  on(d, 'a'); on(d, 'b');
  d.db.update(user).set({ emailVerified: false }).where(eq(user.id, 'b')).run();
  const box = mailbox();
  expect(await run(d, box.send)).toEqual({ sent: 1, skipped: 0, failed: 0 });
  expect(box.sent.map(m => [m.to, m.subject, m.idempotencyKey])).toEqual([['a@example.test', 'Packbinder: dein Oktober 2026', 'monthly-report/a/2026-10']]);
  expect(box.sent[0].signal).toBeInstanceOf(AbortSignal);
  expect(box.sent[0].text).toContain(`${BASE}/de/bestand/rueckblick?monat=2026-10`);
  const token = tokenIn(box.sent[0].text)!;
  expect(box.sent[0].text).toContain(`${BASE}/de/monatsbericht/abmelden?token=${token}`);
  expect(hashOf(d, 'a')).toBe(sha(token));
  expect(JSON.stringify(d.db.select().from(monthlyReportToken).all())).not.toContain(token);
  expect([last(d, 'a'), last(d, 'b'), last(d, 'c')]).toEqual(['2026-10', '2026-09', undefined]);
});

// Abnahme 1: höchstens einmal je Monat, auch nach Neustart und Nachholen; Absturz nach dem Verbuchen schickt nie doppelt; bei MailError am Folgetag noch einmal.
test('at most once a month; an unclear end stays booked, a refused mail is tried again the next day', async () => {
  const d = await collectionDb(tmp(), cleanup);
  stand(d.db, 'a', '2026-10-05', 1000); stand(d.db, 'b', '2026-10-05', 2000); stand(d.db, 'c', '2026-10-05', 3000);
  on(d, 'a'); on(d, 'b'); on(d, 'c');
  const box = mailbox(mail => mail.to === 'b@example.test' ? new MailError(500) : mail.to === 'c@example.test' ? new Error('Frist') : undefined);
  await expect(run(d, box.send)).rejects.toMatchObject({ code: 'MONTHLY_REPORT_FAILED' });
  expect(box.sent.map(m => m.to)).toEqual(['a@example.test']);
  // b: Resend lehnte ab → zurückgenommen; c: unklar → bleibt verbucht.
  expect([last(d, 'a'), last(d, 'b'), last(d, 'c')]).toEqual(['2026-10', '2026-09', '2026-10']);
  const firstHash = hashOf(d, 'b');
  expect(firstHash).toBeTruthy();
  // Neustart am selben Tag und Nachholen am Folgetag: nur b, einmal.
  const again = mailbox();
  expect(await run(d, again.send)).toEqual({ sent: 1, skipped: 0, failed: 0 });
  expect(await run(d, again.send, new Date('2026-11-04T06:37:00Z'))).toEqual({ sent: 0, skipped: 0, failed: 0 });
  expect(again.sent.map(m => m.to)).toEqual(['b@example.test']);
  expect(hashOf(d, 'b')).not.toBe(firstHash);
});

// Spec SMTP §4 Abnahme 3: dieselbe Erwartung über SMTP. Eine Ablehnung (4xx) nimmt zurück, eine nach DATA gekappte Verbindung bleibt verbucht.
test('over SMTP: a refused mail (4xx) is tried again the next day, a cut connection after DATA stays booked', async () => {
  const d = await collectionDb(tmp(), cleanup);
  stand(d.db, 'a', '2026-10-05', 1000); stand(d.db, 'b', '2026-10-05', 2000); stand(d.db, 'c', '2026-10-05', 3000);
  on(d, 'a'); on(d, 'b'); on(d, 'c');
  let refuse = true;
  const smtp = await fakeSmtp({ tls: 'plain', onData: mail => !refuse ? undefined : mail.to[0] === 'b@example.test' ? { code: 451, message: 'Greylisting' } : mail.to[0] === 'c@example.test' ? 'drop' : undefined });
  cleanup(smtp.close);
  const send = createMailer(loadConfig({ SMTP_URL: `smtp://127.0.0.1:${smtp.port}`, SMTP_INSECURE: 'true', MAIL_FROM: 'Packbinder <noreply@example.test>' }))!;
  await expect(run(d, send)).rejects.toMatchObject({ code: 'MONTHLY_REPORT_FAILED' });
  expect(smtp.mails.map(m => m.to[0])).toEqual(['a@example.test']);
  expect(smtp.mails[0].headers['x-packbinder-idempotency-key']).toBe('monthly-report/a/2026-10');
  expect([last(d, 'a'), last(d, 'b'), last(d, 'c')]).toEqual(['2026-10', '2026-09', '2026-10']);
  refuse = false;
  expect(await run(d, send, new Date('2026-11-04T06:37:00Z'))).toEqual({ sent: 1, skipped: 0, failed: 0 });
  expect(smtp.mails.map(m => m.to[0])).toEqual(['a@example.test', 'b@example.test']);
});

test('a marker far behind sends only the previous month; switching on never sends at once', async () => {
  const d = await collectionDb(tmp(), cleanup);
  stand(d.db, 'a', '2026-03-05', 500); stand(d.db, 'a', '2026-10-05', 1000);
  on(d, 'a', '2025-12');
  const box = mailbox();
  expect(await run(d, box.send)).toEqual({ sent: 1, skipped: 0, failed: 0 });
  expect(box.sent.map(m => m.subject)).toEqual(['Packbinder: dein Oktober 2026']);
  expect(last(d, 'a')).toBe('2026-10');

  // Einschalten heute: der Lauf heute schickt nichts.
  const today = calendarDay(new Date(), collectionConfig().timezone);
  stand(d.db, 'b', `${defaultReviewMonth(today)}-05`, 1000);
  await saveMonthlyReport(d.b, { on: true }, { mail: true });
  const now = mailbox();
  expect(await run(d, now.send, new Date())).toMatchObject({ sent: 0 });
  expect(now.sent).toEqual([]);
});

// Abnahme 1: ein hängender Versand endet an der Frist, zählt als fehlgeschlagen, das nächste Konto kommt dran.
test('a hanging send ends at the deadline, counts as failed and the next account still gets its report', async () => {
  const d = await collectionDb(tmp(), cleanup);
  stand(d.db, 'a', '2026-10-05', 1000); stand(d.db, 'b', '2026-10-05', 2000);
  on(d, 'a'); on(d, 'b');
  const sent: string[] = [];
  const send: SendMail = mail => mail.to === 'a@example.test'
    ? new Promise((_, reject) => mail.signal!.addEventListener('abort', () => reject(mail.signal!.reason)))
    : (sent.push(mail.to), Promise.resolve());
  const started = Date.now();
  await expect(run(d, send, NOW, { timeoutMs: 50 })).rejects.toMatchObject({ code: 'MONTHLY_REPORT_FAILED', message: expect.stringContaining('1 fehlgeschlagen') });
  expect(Date.now() - started).toBeLessThan(5000);
  expect(sent).toEqual(['b@example.test']);
  expect(last(d, 'a')).toBe('2026-10');
});

// Abnahme 1: ohne Tagesstand keine Mail, der Monat gilt trotzdem als erledigt; fremde Konten nie im Inhalt.
test('without a daily stand there is no mail but the month is done; each mail holds only its own account', async () => {
  const d = await collectionDb(tmp(), cleanup);
  stand(d.db, 'a', '2026-10-05', 1111); stand(d.db, 'b', '2026-10-05', 2222);
  on(d, 'a'); on(d, 'b'); on(d, 'c');
  d.db.update(user).set({ locale: 'en' }).where(eq(user.id, 'b')).run();
  const box = mailbox();
  expect(await run(d, box.send)).toEqual({ sent: 2, skipped: 1, failed: 0 });
  expect(last(d, 'c')).toBe('2026-10');
  expect(hashOf(d, 'c')).toBeUndefined();
  const [a, b] = box.sent;
  expect([a.to, b.to, b.subject]).toEqual(['a@example.test', 'b@example.test', 'Packbinder: your October 2026']);
  expect(a.text).toContain('11,11'); expect(a.text).not.toContain('22,22');
  expect(b.text).toContain('22.22'); expect(b.text).not.toContain('11.11');
  expect(b.text).toContain(`${BASE}/en/collection/review?month=2026-10`);
  expect(tokenIn(a.text)).not.toBe(tokenIn(b.text));
  expect(hashOf(d, 'b')).toBe(sha(tokenIn(b.text)!));
});

// Abnahme 1: über den Scheduler endet ein Lauf mit Fehlern als Fehler (ohne Adressen); ohne Mailweg gibt es den Job nicht.
test('the scheduled job logs failures as an error without addresses; without a mail route there is no job', async () => {
  const d = await collectionDb(tmp(), cleanup);
  stand(d.db, 'a', '2026-10-05', 1000); on(d, 'a');
  const scheduler = createScheduler(d.db, { timezone: 'UTC', now: () => NOW });
  registerMonthlyReport(scheduler, { sendMail: async () => { throw new MailError(500); }, baseUrl: BASE, timezone: 'UTC' });
  const result = await scheduler.runNow('monthly-report');
  expect(result).toMatchObject({ status: 'error', error: { code: 'MONTHLY_REPORT_FAILED' } });
  expect(JSON.stringify(result)).not.toContain('@');
  const none = createScheduler(d.db, { timezone: 'UTC', now: () => NOW });
  registerMonthlyReport(none, { sendMail: null, baseUrl: BASE, timezone: 'UTC' });
  await expect(none.runNow('monthly-report')).rejects.toThrow('Unbekannter Job');
});

// Nachholen beim Start (catchUp) nur, wenn seit dem letzten Termin nichts gelang und ein Konto fällig ist; sonst kein leerer Lauf im Protokoll.
test('catching up at start runs only when an account is due and no run succeeded since the last slot', async () => {
  const d = await collectionDb(tmp(), cleanup);
  stand(d.db, 'a', '2026-10-05', 1000);
  const box = mailbox();
  const start = async () => {
    const scheduler = createScheduler(d.db, { timezone: 'UTC', now: () => NOW });
    registerMonthlyReport(scheduler, { sendMail: box.send, baseUrl: BASE, timezone: 'UTC' });
    await scheduler.start(); await scheduler.idle(); scheduler.stop();
    return d.db.$client.prepare("SELECT status FROM job_run WHERE job_id = 'monthly-report'").all();
  };
  expect(await start()).toEqual([]);
  on(d, 'a');
  expect(await start()).toEqual([{ status: 'ok' }]);
  expect(box.sent.map(m => m.to)).toEqual(['a@example.test']);
  expect(await start()).toEqual([{ status: 'ok' }]);
});
