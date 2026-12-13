import { createHash, randomBytes } from 'node:crypto';
import type { UserContext } from '../auth/types';
import { collectionConfig, fail } from '../collection/rules';
import { collectionTransaction } from '../collection/transaction';
import type { Db } from '../db/client';
import type { MonthlyReportSection } from '../exchange/format';
import { workerQueue } from '../jobs/queue';
import { lastSuccessfulRun, type Scheduler } from '../jobs/scheduler';
import { MailError } from '../mail/mail';
import type { SendMail } from '../mail/types';
import { sourceModules } from '../modules/sources';
import { monthlyReportRecipients, redeemMonthlyReportToken } from '../userdata/instance/monthly-report';
import { routing } from '../../i18n/routing';
import { calendarDay } from './day';
import { monthlyReportText } from './monthly-report-text';
import { claimMonthlyReport, monthlyReportSetting, releaseMonthlyReport, skipMonthlyReport, writeMonthlyReportSetting } from './repo/monthly-report';
import { valueRuleState } from './repo/value-rules';
import { defaultReviewMonth, monthMovers, monthReview, type MonthReview } from './review';

// Monatsbericht per Mail (Spec Monatsbericht): Schalter je Konto, Standard aus. Die Zahlen kommen nur aus `review.ts`.
const previousMonth = () => defaultReviewMonth(calendarDay(new Date(), collectionConfig().timezone));
/**
 * Der Wechsel von aus nach an verbucht den Vormonat, wenn der Marker leer oder älter ist: die erste Mail kommt erst am nächsten Monatsanfang (§2.1).
 * Ist der Bericht schon an, bleibt der Marker: sonst verschluckte ein unverändertes Speichern einen Monat, den ein `MailError` offen ließ.
 */
function switchTo(ctx: UserContext, on: boolean): void {
  const { on: was, last } = monthlyReportSetting(ctx); const month = previousMonth();
  writeMonthlyReportSetting(ctx, { on, last: on && !was && (last === null || last < month) ? month : last });
}

export async function getMonthlyReport(ctx: UserContext): Promise<{ on: boolean }> { return { on: monthlyReportSetting(ctx).on }; }
/** `mail`: hat die Instanz einen Mailweg (`createMailer`)? Ohne ihn lässt sich der Bericht nur ausschalten. */
export async function saveMonthlyReport(ctx: UserContext, input: { on: boolean }, opts: { mail: boolean }): Promise<void> {
  const on = input?.on === true;
  if (on && !opts.mail) fail('MAIL_NOT_CONFIGURED');
  collectionTransaction(ctx, scoped => switchTo(scoped, on));
}
/** Abschnitt `monthlyReport`: nur der Schalter; Marker und Abmeldelink gelten nur in dieser Instanz. */
export function exportMonthlyReport(ctx: UserContext): MonthlyReportSection { return { on: monthlyReportSetting(ctx).on }; }
/**
 * Beim Wiederherstellen (ins leere Konto, in dessen Transaktion): `on` wie Einschalten, ein älterer Export ohne Abschnitt ergibt „aus“. Der Marker reist
 * nie mit; hatte das Zielkonto den Bericht schon an, bleibt sein Marker wie beim unveränderten Speichern.
 */
export function restoreMonthlyReport(ctx: UserContext, section: MonthlyReportSection | undefined): void {
  switchTo(ctx, section?.on === true);
}

// Versand (Spec Monatsbericht §2.2): täglich, je Konto höchstens ein Bericht je Monat. Erst verbuchen, dann senden: im schlimmsten Fall fehlt ein
// Bericht, doppelt kommt er nie. Nur ein `MailError` (Resend lehnte ab) nimmt die Verbuchung zurück; der nächste tägliche Lauf versucht es dann wieder.
export const MONTHLY_REPORT_CRON = '37 6 * * *';
const SEND_TIMEOUT_MS = 15_000;
const PAUSE_MS = 200;
const MONTH_PARAM = { de: 'monat', en: 'month' } as const;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const pause = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (!ms) { resolve(); return; }
  const abort = () => { clearTimeout(timer); reject(signal.reason); };
  const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
  signal.addEventListener('abort', abort, { once: true });
});
/** Quellen der gezeigten Marktwerte mit jüngstem Datenstand, wie die Fußzeile der Seite. */
function sourceNotes(values: MonthReview['sources']): { name: string; day: string | null }[] {
  const notes = new Map<string, { name: string; day: string | null }>();
  for (const { source, priceDay } of values) {
    const known = notes.get(source);
    if (known) { if (priceDay && (!known.day || priceDay > known.day)) known.day = priceDay; continue; }
    notes.set(source, { name: sourceModules().find(s => s.id === source)?.name ?? source, day: priceDay });
  }
  return [...notes.values()];
}

export type MonthlyReportRun = { sent: number; skipped: number; failed: number };
/** Ein Lauf über alle fälligen Konten; ein Fehler bei einem Konto stoppt die übrigen nicht. Mit `failed > 0` endet er als Fehler, ohne Adressen. */
export async function sendMonthlyReports(opts: { db: Db; now: Date; signal: AbortSignal; sendMail: SendMail; baseUrl: string; timezone: string; pauseMs?: number; timeoutMs?: number }): Promise<MonthlyReportRun> {
  const { db, now, signal, sendMail, baseUrl, timezone } = opts;
  const today = calendarDay(now, timezone); const month = defaultReviewMonth(today);
  const counts: MonthlyReportRun = { sent: 0, skipped: 0, failed: 0 };
  let first = true;
  for (const account of monthlyReportRecipients(db, month)) {
    signal.throwIfAborted();
    const ctx: UserContext = { userId: account.userId, role: account.role, db };
    try {
      const review = await monthReview(ctx, month, { today, timezone });
      // Ohne Tagesstand keine Mail; der Monat gilt trotzdem als erledigt, damit kein Nachholen eine alte Mail schickt.
      if (!review.byCurrency.length) { collectionTransaction(ctx, scoped => skipMonthlyReport(scoped, month)); counts.skipped++; continue; }
      const movers = await monthMovers(ctx, month, { today, timezone });
      if (!first) await pause(opts.pauseMs ?? PAUSE_MS, signal);
      first = false;
      const token = randomBytes(32).toString('base64url');
      const claim = collectionTransaction(ctx, scoped => claimMonthlyReport(scoped, month, hash(token), now.toISOString()));
      if (!claim) { counts.skipped++; continue; }
      const { locale } = account;
      const reviewUrl = new URL(`/${locale}${routing.pathnames['/collection/review'][locale]}`, baseUrl); reviewUrl.searchParams.set(MONTH_PARAM[locale], month);
      const unsubscribeUrl = new URL(`/${locale}${routing.pathnames['/monthly-report/unsubscribe'][locale]}`, baseUrl); unsubscribeUrl.searchParams.set('token', token);
      const { subject, text } = monthlyReportText(review, movers, { locale, reviewUrl: reviewUrl.href, unsubscribeUrl: unsubscribeUrl.href,
        notes: sourceNotes([...review.sources, ...movers.sources]), discounted: valueRuleState(ctx).on });
      try {
        await sendMail({ to: account.email, subject, text, idempotencyKey: `monthly-report/${account.userId}/${month}`, signal: AbortSignal.any([signal, AbortSignal.timeout(opts.timeoutMs ?? SEND_TIMEOUT_MS)]) });
        counts.sent++;
      } catch (error) {
        counts.failed++;
        if (error instanceof MailError) collectionTransaction(ctx, scoped => releaseMonthlyReport(scoped, month, claim.previous));
      }
    } catch (error) {
      if (signal.aborted) throw error;
      counts.failed++;
    }
  }
  if (counts.failed > 0) throw Object.assign(new Error(`Monatsbericht: ${counts.sent} gesendet, ${counts.skipped} übersprungen, ${counts.failed} fehlgeschlagen`), { code: 'MONTHLY_REPORT_FAILED' });
  return counts;
}

/**
 * Job `monthly-report` über die Worker-Queue, täglich mit Nachholen; ohne Mailweg der Instanz gibt es ihn nicht. Nachgeholt wird beim Start nur,
 * wenn seit dem letzten Termin kein Lauf gelang und ein Konto fällig ist.
 */
export function registerMonthlyReport(scheduler: Scheduler, opts: { sendMail: SendMail | null; baseUrl: string; timezone: string }): void {
  const { sendMail } = opts;
  if (!sendMail) return;
  const serial = workerQueue(scheduler);
  scheduler.register({ id: 'monthly-report', cron: MONTHLY_REPORT_CRON, scope: 'instance', catchUp: true,
    async isDue(db, slot) {
      const last = await lastSuccessfulRun(db, 'monthly-report');
      return !(last && last >= slot) && monthlyReportRecipients(db, defaultReviewMonth(calendarDay(slot, opts.timezone))).length > 0;
    },
    async run({ db, now, signal }) { return serial(signal, () => sendMonthlyReports({ db, now, signal, sendMail, baseUrl: opts.baseUrl, timezone: opts.timezone })); } });
}

/** Abmeldelink einlösen (§2.1): nur ein Token im Format, nur über seinen Hash; `false` für falsch, benutzt oder ersetzt, ohne zu verraten, ob es das Konto gibt. */
export function unsubscribeMonthlyReport(db: Db, token: string): boolean {
  return typeof token === 'string' && TOKEN.test(token) && redeemMonthlyReportToken(db, hash(token));
}
