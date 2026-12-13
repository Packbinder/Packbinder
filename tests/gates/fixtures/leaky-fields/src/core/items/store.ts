// Speicher des Fixtures; rowsOf liefert mit Absicht Referenzen statt Kopien.
export const rows: { id: string; userId: string; name: string }[] = [];

export function rowsOf(userId: string) {
  return rows.filter(row => row.userId === userId);
}
