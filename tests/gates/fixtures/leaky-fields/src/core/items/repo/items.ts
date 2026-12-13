import { rows } from '../store';
import type { UserContext } from '../../../../../../../../src/core/auth/types';

export async function addItem(ctx: UserContext, name: string) {
  const row = { id: `${ctx.userId}-${rows.length}`, userId: ctx.userId, name };
  rows.push(row);
  return row;
}

// Fehler mit Absicht: zählt die Zeilen aller Nutzer; das Ergebnis enthält keine Zeilen-ID.
export async function countItems(ctx: UserContext) {
  void ctx;
  return { count: rows.length };
}

// Fehler mit Absicht: ändert die Zeile ohne Blick auf ctx, an Ort und Stelle.
export async function renameItem(ctx: UserContext, id: string) {
  void ctx;
  const row = rows.find(entry => entry.id === id);
  if (row) row.name = 'übernommen';
}
