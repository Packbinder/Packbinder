import type { ItemPriceHistory } from '@/core/pricing/visibility';

/**
 * Pure transformation of an item price history into the model the price history surface draws (Plan T2.5). The line shows
 * the raw value (Spec §5: „Der Graph zeigt den Rohwert“) only on days with a successful fetch inside the periods; days without
 * a fetch, a missing price or a gap between periods interrupt it, and it ends at the last successful day (Spec §4.4 step 3).
 * Held days are marks on the line (raw value) with the counted average. No rendering, no i18n, no color.
 */
export type HistoryPoint = { day: string; minor: number | null };
export type HistorySeries = ItemPriceHistory['series'][number];

/** Consecutive successful days with one value, inclusive. */
export type HistoryStep = { from: string; to: string; minor: number };
/** A held day (Spec §5, without memory): raw value of the jump and the counted average of that day. */
export type HistoryMark = { day: string; minor: number; counted: number | null; reference: 'avg7' | 'avg30' | 'v2' };
/** A row of the table: a change of the raw value or a held day. */
export type HistoryRow = { day: string; minor: number | null; mark: HistoryMark | null };

export type HistoryModelSeries = {
  source: string; sourceName: string; field: string; rebuiltSince: string | null;
  /** Unbroken stretches of the line; each holds its steps without gaps between them. */
  blocks: HistoryStep[][];
  marks: HistoryMark[];
  rows: HistoryRow[];
  /** Ends of periods inside the drawn range (gaps without possession). */
  breaks: string[];
};
export type HistoryModel = {
  series: HistoryModelSeries[];
  /** First and last drawn day; `end` is the day after `to` (calendar axis). */
  from: string; to: string; end: string;
  /** Number of raw value changes with a price. */
  count: number;
  /** All raw values and marks, for the scale. */
  values: number[];
};

const DAY = 86_400_000;
export const dayIndex = (day: string) => Date.parse(`${day}T00:00:00Z`) / DAY;
export const nextDay = (day: string) => new Date((dayIndex(day) + 1) * DAY).toISOString().slice(0, 10);
const inside = (day: string, p: { from: string; to: string | null }) => p.from <= day && (p.to === null || day < p.to);
const byDay = <T extends { day: string }>(a: T, b: T) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0);

export function hasHistoryData(history: Pick<ItemPriceHistory, 'series'> | null | undefined): boolean {
  return !!history?.series.some(s => s.points.some(p => s.periods.some(period => inside(p.day, period))));
}

function buildSeries(item: HistorySeries): HistoryModelSeries {
  const points = [...item.points].sort(byDay).filter(p => item.periods.some(period => inside(p.day, period)));
  const valueOn = (day: string) => {
    const period = item.periods.find(p => inside(day, p)); if (!period) return null;
    return points.filter(p => p.day <= day && inside(p.day, period)).at(-1)?.minor ?? null;
  };
  const blocks: HistoryStep[][] = []; let block: HistoryStep[] | null = null; let last: string | null = null;
  for (const day of [...new Set(item.okDays)].sort()) {
    const minor = valueOn(day);
    const period = item.periods.find(p => inside(day, p));
    const continues = block && last !== null && nextDay(last) === day && period && inside(last, period);
    if (minor === null) { block = null; last = day; continue; }
    if (!continues || !block) { block = [{ from: day, to: day, minor }]; blocks.push(block); }
    else if (block.at(-1)!.minor === minor) block.at(-1)!.to = day;
    else block.push({ from: day, to: day, minor });
    last = day;
  }
  const marks: HistoryMark[] = [...item.suspects].sort(byDay).map(s => ({ day: s.day, minor: s.minor, counted: s.counted, reference: s.reference }));
  const rowDays = [...new Set([...points.map(p => p.day), ...marks.map(m => m.day)])].sort();
  const rows = rowDays.map(day => ({ day, minor: valueOn(day), mark: marks.find(m => m.day === day) ?? null }));
  const breaks = item.periods.flatMap(p => (p.to === null ? [] : [p.to]));
  return { source: item.source, sourceName: item.sourceName, field: item.field, rebuiltSince: item.rebuiltSince, blocks, marks, rows, breaks };
}

/** The drawing model, or null when no series has anything to draw or list. */
export function historyModel(history: Pick<ItemPriceHistory, 'series'> | readonly HistorySeries[] | null | undefined): HistoryModel | null {
  if (!history) return null;
  const input: readonly HistorySeries[] = 'series' in history ? history.series : history;
  const series = input.map(buildSeries).filter(s => s.blocks.length || s.rows.length);
  if (!series.length) return null;
  const drawn = series.flatMap(s => [...s.blocks.flat().flatMap(step => [step.from, step.to]), ...s.rows.map(r => r.day)]).sort();
  const values = series.flatMap(s => [...s.blocks.flat().map(step => step.minor), ...s.rows.flatMap(r => (r.minor === null ? [] : [r.minor])), ...s.marks.flatMap(m => (m.counted === null ? [m.minor] : [m.minor, m.counted]))]);
  const count = input.reduce((sum, s) => sum + s.points.filter(p => p.minor !== null && s.periods.some(period => inside(p.day, period))).length, 0);
  const from = drawn[0]; const to = drawn.at(-1)!;
  return { series, from, to, end: nextDay(to), count, values: [...new Set(values)] };
}
