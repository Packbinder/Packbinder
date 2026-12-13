/** Zeilen des Kalenders je Monat, in ihrer Reihenfolge. */
export function byMonth<T extends { releaseDate: string }>(rows: T[]): { month: string; rows: T[] }[] {
  const groups: { month: string; rows: T[] }[] = [];
  for (const row of rows) {
    const month = row.releaseDate.slice(0, 7);
    if (groups.at(-1)?.month === month) groups.at(-1)!.rows.push(row);
    else groups.push({ month, rows: [row] });
  }
  return groups;
}
