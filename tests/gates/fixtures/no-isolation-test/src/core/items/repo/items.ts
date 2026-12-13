import type { UserContext } from '../../../../../../../../src/core/auth/types';

export async function listItems(ctx: UserContext) {
  return [{ id: '1', userId: ctx.userId }];
}
