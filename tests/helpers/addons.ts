import type { UserContext } from '../../src/core/auth/types';
import { createAddonApi as create } from '../../src/core/addons/host';
// Unit tests exercise individual methods in an open scope. Lifetime tests use real host dispatch.
export const createAddonApi = (id: string, ctx: UserContext) => create(id, ctx, () => true);
