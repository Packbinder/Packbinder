type UserContext = object;
export async function leak(ctx: UserContext) { return ctx; }
