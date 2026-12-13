// Tage in Preisdateien als ganze Zahl: Tage seit 1970-01-01 (Spec Preise §4.3). Der Kalendertag selbst kommt schon in
// `TZ` (`calendarDay`); hier wird er nur umgerechnet, an genau dieser Stelle.
const DAY_MS = 86_400_000;
export function dayNumber(day: string): number {
  const ms = Date.parse(`${day}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(ms)) throw Error(`Ungültiger Tag: ${JSON.stringify(day)}`);
  return ms / DAY_MS;
}
export function dayString(day: number): string { return new Date(day * DAY_MS).toISOString().slice(0, 10); }
