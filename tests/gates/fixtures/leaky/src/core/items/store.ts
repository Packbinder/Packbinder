// Speicher des Fixtures; rowsOf ist die Wahrheit aus Sicht des Tests.
export const rows: { id: string; userId: string; name?: string }[] = [];

export function rowsOf(userId: string) {
  return rows.filter(row => row.userId === userId).map(row => ({ ...row }));
}
