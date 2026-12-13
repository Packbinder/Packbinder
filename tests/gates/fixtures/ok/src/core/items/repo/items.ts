import { rows } from '../store';
import type { UserContext } from '../../../../../../../../src/core/auth/types';

export async function addItem(ctx: UserContext, name: string) {
  const row = { id: `${ctx.userId}-${rows.length}`, userId: ctx.userId, name };
  rows.push(row);
  return row;
}

export const listItems = async (ctx: UserContext) => rows.filter(row => row.userId === ctx.userId);

export async function deleteItem(ctx: UserContext, id: string) {
  const index = rows.findIndex(row => row.id === id && row.userId === ctx.userId);
  if (index >= 0) rows.splice(index, 1);
}
