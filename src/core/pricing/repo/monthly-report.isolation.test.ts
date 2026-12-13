import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../../tests/helpers/collection';
import { expectIsolation } from '../../../../tests/helpers/isolation';
import { useCleanup, useTmpDir } from '../../../../tests/helpers/tmp';
import { monthlyReportToken, userPreference } from '../../db/schema/themes';
import * as repo from './monthly-report';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());

// Spec Monatsbericht §2.1: Schalter, Marker und Abmeldelink nur des eigenen Kontos. Wird ohne Kontofilter rot.
test('the monthly report setting and its link of one account never reach another', async () => {
  const { db, a, b } = await collectionDb(tmp(), cleanup);
  await expectIsolation({ users: [a, b],
    seed: async ctx => {
      repo.writeMonthlyReportSetting(ctx, { on: true, last: ctx.userId === a.userId ? '2026-08' : '2026-09' });
      repo.claimMonthlyReport(ctx, ctx.userId === a.userId ? '2026-09' : '2026-10', `hash-${ctx.userId}`, 'now');
      return [`hash-${ctx.userId}`];
    },
    rowsOf: async userId => [...db.select().from(userPreference).where(eq(userPreference.userId, userId)).all(), ...db.select().from(monthlyReportToken).where(eq(monthlyReportToken.userId, userId)).all()],
    read: { monthlyReportSetting: async ctx => repo.monthlyReportSetting(ctx) },
    write: {
      writeMonthlyReportSetting: async ctx => repo.writeMonthlyReportSetting(ctx, { on: false, last: '2020-01' }),
      claimMonthlyReport: async ctx => repo.claimMonthlyReport(ctx, '2030-01', 'hash-new', 'now'),
      releaseMonthlyReport: async ctx => repo.releaseMonthlyReport(ctx, '2026-10', '2026-09'),
      skipMonthlyReport: async ctx => repo.skipMonthlyReport(ctx, '2030-02'),
    },
  });
  expect(repo.monthlyReportSetting({ ...a, userId: 'c' })).toEqual({ on: false, last: null });
});

// Spec Monatsbericht §2.2: Verbuchen nur, wenn der Bericht eingeschaltet und der Monat noch offen ist; ein neuer Bericht ersetzt den Link.
test('claiming marks an open month once and replaces the link; release only undoes that month; skip only moves forward', async () => {
  const { db, a } = await collectionDb(tmp(), cleanup);
  const token = () => db.select({ hash: monthlyReportToken.tokenHash }).from(monthlyReportToken).where(eq(monthlyReportToken.userId, 'a')).get()?.hash;
  expect(repo.claimMonthlyReport(a, '2026-10', 'h1', 'now')).toBe(false);
  repo.writeMonthlyReportSetting(a, { on: true, last: '2026-08' });
  expect(repo.claimMonthlyReport(a, '2026-10', 'h1', 'now')).toEqual({ previous: '2026-08' });
  expect(token()).toBe('h1');
  expect(repo.claimMonthlyReport(a, '2026-10', 'h2', 'now')).toBe(false);
  expect(token()).toBe('h1');
  expect(repo.releaseMonthlyReport(a, '2026-09', '2026-08')).toBe(false);
  expect(repo.releaseMonthlyReport(a, '2026-10', '2026-08')).toBe(true);
  expect(repo.monthlyReportSetting(a)).toEqual({ on: true, last: '2026-08' });
  expect(repo.claimMonthlyReport(a, '2026-10', 'h2', 'now')).toEqual({ previous: '2026-08' });
  expect(token()).toBe('h2');
  expect(repo.skipMonthlyReport(a, '2026-09')).toBe(false);
  expect(repo.skipMonthlyReport(a, '2026-11')).toBe(true);
  expect(repo.monthlyReportSetting(a)).toEqual({ on: true, last: '2026-11' });
  repo.writeMonthlyReportSetting(a, { on: false, last: '2026-11' });
  expect(repo.skipMonthlyReport(a, '2026-12')).toBe(false);
});
