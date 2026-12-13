import { expect, test } from 'vitest';
import { calendarDay, calendarDays } from './day';

test('reused calendar formatter preserves local dates across midnight and daylight saving changes', () => {
  const dates = ['2026-03-28T23:30:00Z', '2026-03-29T22:30:00Z', '2026-10-25T23:30:00Z'].map(s => new Date(s));
  const berlin = calendarDays('Europe/Berlin'); const utc = calendarDays('UTC');
  expect(dates.map(berlin)).toEqual(['2026-03-29', '2026-03-30', '2026-10-26']);
  expect(dates.map(utc)).toEqual(['2026-03-28', '2026-03-29', '2026-10-25']);
  for (const day of dates) expect(berlin(day)).toBe(calendarDay(day, 'Europe/Berlin'));
});
