import { expect, test } from 'vitest';
import { hasHistoryData, historyModel, type HistorySeries } from './price-history-points';

// Zeichenmodell des Preisverlaufs (Plan T2.5, Spec §4.4 Schritt 3 und §5): die Linie zeigt den Rohwert an Tagen mit
// erfolgreichem Abruf, Ausreißer sind nur Marken daneben. Nachbesserung H1/H3/M3 aus dem Gegenlesen von PR #48.
const days = (from: number, to: number, month = '10') => Array.from({ length: to - from + 1 }, (_, n) => `2026-${month}-${String(from + n).padStart(2, '0')}`);
const series = (patch: Partial<HistorySeries>): HistorySeries => ({ source: 'cardmarket', sourceName: 'Cardmarket', currency: 'EUR', externalId: '1', field: 'trend', rebuiltSince: null,
  periods: [{ from: '2026-10-01', to: null }], points: [], suspects: [], okDays: days(1, 5), ...patch });

test('H1: a held jump stays on the line at the raw value; the mark carries the counted average', () => {
  const model = historyModel([series({
    points: [{ day: '2026-10-01', minor: 100 }, { day: '2026-10-03', minor: 300 }],
    suspects: [{ day: '2026-10-03', minor: 300, counted: 110, reference: 'avg7' }, { day: '2026-10-04', minor: 300, counted: 120, reference: 'avg7' }],
  })])!;
  expect(model.series[0].blocks).toEqual([[{ from: '2026-10-01', to: '2026-10-02', minor: 100 }, { from: '2026-10-03', to: '2026-10-05', minor: 300 }]]);
  expect(model.series[0].marks).toEqual([{ day: '2026-10-03', minor: 300, counted: 110, reference: 'avg7' }, { day: '2026-10-04', minor: 300, counted: 120, reference: 'avg7' }]);
  // Tabelle: jeder gehaltene Tag hat eine Zeile mit Rohwert und Marke, auch ohne neuen Rohwert.
  expect(model.series[0].rows).toEqual([
    { day: '2026-10-01', minor: 100, mark: null },
    { day: '2026-10-03', minor: 300, mark: model.series[0].marks[0] },
    { day: '2026-10-04', minor: 300, mark: model.series[0].marks[1] },
  ]);
  expect(model.to).toBe('2026-10-05');
});

test('H3: days without a successful fetch break the line, and it ends at the last successful day', () => {
  const model = historyModel([series({ points: [{ day: '2026-10-01', minor: 100 }, { day: '2026-10-06', minor: 120 }], okDays: ['2026-10-01', '2026-10-02', '2026-10-05', '2026-10-06'] })])!;
  expect(model.series[0].blocks).toEqual([
    [{ from: '2026-10-01', to: '2026-10-02', minor: 100 }],
    [{ from: '2026-10-05', to: '2026-10-05', minor: 100 }, { from: '2026-10-06', to: '2026-10-06', minor: 120 }],
  ]);
  expect(model.to).toBe('2026-10-06');
  expect(model.end).toBe('2026-10-07');
});

test('a NULL ends the value; periods are half-open and a point on their end belongs to the next', () => {
  const model = historyModel([series({
    periods: [{ from: '2026-10-01', to: '2026-10-03' }, { from: '2026-10-04', to: null }],
    points: [{ day: '2026-10-01', minor: 100 }, { day: '2026-10-02', minor: null }, { day: '2026-10-04', minor: 130 }],
    okDays: ['2026-10-01', '2026-10-02', '2026-10-04', '2026-10-05'],
  })])!;
  expect(model.series[0].blocks).toEqual([[{ from: '2026-10-01', to: '2026-10-01', minor: 100 }], [{ from: '2026-10-04', to: '2026-10-05', minor: 130 }]]);
  expect(model.series[0].rows.map(r => [r.day, r.minor])).toEqual([['2026-10-01', 100], ['2026-10-02', null], ['2026-10-04', 130]]);
  expect(model.count).toBe(2);
});

test('the scale holds every raw value and every mark; no data gives no model', () => {
  const model = historyModel([series({ points: [{ day: '2026-10-01', minor: 100 }], suspects: [{ day: '2026-10-02', minor: 50, counted: 90, reference: 'avg30' }] })])!;
  expect(model.values.sort((a, b) => a - b)).toEqual([50, 90, 100]);
  expect(hasHistoryData({ series: [series({ points: [{ day: '2026-10-01', minor: 100 }] })] })).toBe(true);
  expect(hasHistoryData({ series: [series({ points: [] })] })).toBe(false);
  expect(historyModel({ series: [series({ points: [], okDays: [] })] })).toBeNull();
  expect(historyModel(null)).toBeNull();
});
