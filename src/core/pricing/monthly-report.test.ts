import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { collectionConfig } from '../collection/rules';
import { userPreference } from '../db/schema/themes';
import { exportCollection } from '../exchange/export';
import { restoreCollection } from '../exchange/restore';
import { calendarDay } from './day';
import { getMonthlyReport, saveMonthlyReport } from './monthly-report';
import { defaultReviewMonth } from './review';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());
const lastDone = (d: Awaited<ReturnType<typeof collectionDb>>, userId: string) => d.db.select({ last: userPreference.monthlyReportLast }).from(userPreference).where(eq(userPreference.userId, userId)).get()?.last;
const previousMonth = () => defaultReviewMonth(calendarDay(new Date(), collectionConfig().timezone));

// Spec Monatsbericht §2.1: Standard aus; Einschalten verbucht den Vormonat, die erste Mail kommt also erst am nächsten Monatsanfang.
test('the report starts off; switching it on marks the previous month as done and never sends at once', async () => {
  const d = await collectionDb(tmp(), cleanup);
  expect(await getMonthlyReport(d.a)).toEqual({ on: false });
  await saveMonthlyReport(d.a, { on: true }, { mail: true });
  expect(await getMonthlyReport(d.a)).toEqual({ on: true });
  expect(lastDone(d, 'a')).toBe(previousMonth());
  // Ein älterer Marker springt beim Einschalten auf den Vormonat, ein jüngerer bleibt.
  d.db.update(userPreference).set({ monthlyReportOn: false, monthlyReportLast: '2025-01' }).where(eq(userPreference.userId, 'a')).run();
  await saveMonthlyReport(d.a, { on: true }, { mail: true });
  expect(lastDone(d, 'a')).toBe(previousMonth());
  d.db.update(userPreference).set({ monthlyReportLast: '2999-01' }).where(eq(userPreference.userId, 'a')).run();
  await saveMonthlyReport(d.a, { on: true }, { mail: true });
  expect(lastDone(d, 'a')).toBe('2999-01');
  // Ausschalten lässt den Marker stehen; das andere Konto bleibt unberührt.
  await saveMonthlyReport(d.a, { on: false }, { mail: true });
  expect(await getMonthlyReport(d.a)).toEqual({ on: false });
  expect(lastDone(d, 'a')).toBe('2999-01');
  expect(await getMonthlyReport(d.b)).toEqual({ on: false });
  expect(lastDone(d, 'b')).toBeUndefined();
});

// Spec Monatsbericht §2.1: ohne Mailweg der Instanz kein Einschalten; Ausschalten geht immer.
test('without a mail route the report cannot be switched on, but it can be switched off', async () => {
  const d = await collectionDb(tmp(), cleanup);
  await expect(saveMonthlyReport(d.a, { on: true }, { mail: false })).rejects.toMatchObject({ body: { code: 'MAIL_NOT_CONFIGURED' } });
  expect(await getMonthlyReport(d.a)).toEqual({ on: false });
  await saveMonthlyReport(d.a, { on: true }, { mail: true });
  await saveMonthlyReport(d.a, { on: false }, { mail: false });
  expect(await getMonthlyReport(d.a)).toEqual({ on: false });
});

// Spec Monatsbericht §2.1 (Befund 7): Abschnitt `monthlyReport` nur mit dem Schalter; Marker und Token reisen nie mit; ohne Abschnitt aus.
test('export carries only the switch; restore with it on marks the previous month, without the section it is off', async () => {
  const d = await collectionDb(tmp(), cleanup);
  await saveMonthlyReport(d.a, { on: true }, { mail: true });
  d.db.update(userPreference).set({ monthlyReportLast: '2999-01' }).where(eq(userPreference.userId, 'a')).run();
  const file = await exportCollection(d.a);
  expect(file.monthlyReport).toEqual({ on: true });
  expect(JSON.stringify(file)).not.toContain('2999-01');
  await expect(restoreCollection(d.b, JSON.stringify({ ...file, monthlyReport: { on: true, last: '2999-01' } }))).rejects.toMatchObject({ body: { code: 'INVALID_EXPORT' } });
  await expect(restoreCollection(d.b, JSON.stringify(file))).resolves.toEqual({ warnings: [] });
  expect(await getMonthlyReport(d.b)).toEqual({ on: true });
  expect(lastDone(d, 'b')).toBe(previousMonth());

  const older = structuredClone(file); delete older.monthlyReport;
  await saveMonthlyReport(d.c, { on: true }, { mail: true });
  await expect(restoreCollection(d.c, JSON.stringify(older))).resolves.toEqual({ warnings: [] });
  expect(await getMonthlyReport(d.c)).toEqual({ on: false });

  await saveMonthlyReport(d.a, { on: false }, { mail: true });
  expect((await exportCollection(d.a)).monthlyReport).toEqual({ on: false });
});

// Gegenlesen PR #132 (medium): Unverändert speichern, während der Bericht an ist, setzt den Marker nicht vor. Sonst verschluckte es den Monat,
// den ein MailError zurückgenommen hat; vorgesetzt wird nur beim Wechsel von aus nach an.
test('saving the switch unchanged after a refused mail keeps the open month', async () => {
  const d = await collectionDb(tmp(), cleanup);
  await saveMonthlyReport(d.a, { on: true }, { mail: true });
  d.db.update(userPreference).set({ monthlyReportLast: '2025-01' }).where(eq(userPreference.userId, 'a')).run();
  await saveMonthlyReport(d.a, { on: true }, { mail: true });
  expect(lastDone(d, 'a')).toBe('2025-01');
  await saveMonthlyReport(d.a, { on: false }, { mail: true });
  await saveMonthlyReport(d.a, { on: true }, { mail: true });
  expect(lastDone(d, 'a')).toBe(previousMonth());
});
