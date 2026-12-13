import { passkey as passkeyPlugin } from '@better-auth/passkey';
// Nur für `pnpm auth:schema`: dieselben Felder wie createAuth, ohne Import von schema/auth.ts (die Datei entsteht hier).
import Database from 'better-sqlite3';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { emailAndPasswordOptions, userAdditionalFields } from './fields';

const relyingParty = new URL(process.env.BASE_URL ?? 'http://localhost:3000');
const memDb = drizzle(new Database(':memory:'));

export const auth = betterAuth({
  database: drizzleAdapter(memDb, { provider: 'sqlite' }),
  emailAndPassword: emailAndPasswordOptions,
  session: { freshAge: 600 },
  plugins: [passkeyPlugin({ rpName: 'Packbinder', rpID: relyingParty.hostname, origin: relyingParty.origin, authenticatorSelection: { residentKey: 'required', userVerification: 'required' } })],
  user: { additionalFields: userAdditionalFields },
});
