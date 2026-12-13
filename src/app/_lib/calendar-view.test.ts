import { expect, test } from 'vitest';
import { byMonth } from './calendar-view';

test('groups rows by month in their order', () => {
  const rows = [{ releaseDate: '2026-11-02', id: 'a' }, { releaseDate: '2026-11-20', id: 'b' }, { releaseDate: '2027-01-15', id: 'c' }];
  expect(byMonth(rows)).toEqual([{ month: '2026-11', rows: [rows[0], rows[1]] }, { month: '2027-01', rows: [rows[2]] }]);
  expect(byMonth([])).toEqual([]);
});
