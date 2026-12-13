import { rows } from '../store';
import type { UserContext } from '../../../../../../../../src/core/auth/types';

export async function addItem(ctx: UserContext) {
  const row = { id: `${ctx.userId}-${rows.length}`, userId: ctx.userId };
  rows.push(row);
  return row;
}

// Fehler mit Absicht: ctx wird angenommen, aber ignoriert.
export async function listItems(ctx: UserContext) {
  void ctx;
  return rows;
}

export async function deleteItem(ctx: UserContext, id: string) {
  void ctx;
  const index = rows.findIndex(row => row.id === id);
  if (index >= 0) rows.splice(index, 1);
}
