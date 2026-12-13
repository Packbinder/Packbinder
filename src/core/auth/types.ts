import type { Db } from '../db/client';
export type UserContext = { userId: string; role: 'admin' | 'user'; db?: Db };
