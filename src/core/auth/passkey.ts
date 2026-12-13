import type { AuthenticationResponseJSON } from '@simplewebauthn/browser';
import { getRuntime } from '../runtime';
import { withCritical } from './critical';
import { apiError } from './errors';
import { limitPasskey } from './sign-in-limit';
import type { UserContext } from './types';

export async function passkeySession(ctx: UserContext, headers: Headers, fresh = false) {
  const session = await getRuntime().auth.api.getSession({ headers, query: { disableCookieCache: true } });
  if (!session || session.user.id !== ctx.userId) throw apiError('UNAUTHORIZED');
  const freshUntil = new Date(session.session.createdAt).getTime() + 600_000;
  if (fresh && Date.now() >= freshUntil) throw apiError('SESSION_NOT_FRESH');
  return { ...session, freshUntil, fresh: Date.now() < freshUntil };
}
export function assertPasskeyLimit(userId: string) {
  const { db } = getRuntime();
  if ((db.$client.prepare('SELECT count(*) AS n FROM passkey WHERE user_id = ?').get(userId) as { n: number }).n >= 10) throw apiError('PASSKEY_LIMIT');
}
function nameOf(name: unknown) {
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 64) throw apiError('INVALID_NAME');
  return name.trim();
}
/** Only authenticator bytes covered by the subsequently verified signature are trusted. */
export function assertUserVerified(response: unknown) {
  const encoded = (response as { response?: { authenticatorData?: unknown } })?.response?.authenticatorData;
  if (typeof encoded !== 'string' || encoded.length > 32_768) throw apiError('PASSKEY_FAILED');
  const data = Buffer.from(encoded, 'base64url');
  if (data.length < 37 || !(data[32] & 4)) throw apiError('PASSKEY_FAILED');
}
export async function passkeySignInOptions(headers: Headers) {
  const { auth } = getRuntime();
  return limitPasskey(auth, headers, true, async () => ({ ...await auth.api.generatePasskeyAuthenticationOptions({ headers }), userVerification: 'required' as const }));
}
export async function verifyPasskeySignIn(headers: Headers, response: unknown) {
  const { auth } = getRuntime();
  return limitPasskey(auth, headers, false, () => withCritical(async () => {
    assertUserVerified(response);
    try { await auth.api.verifyPasskeyAuthentication({ headers, body: { response: response as AuthenticationResponseJSON } }); }
    catch { throw apiError('PASSKEY_FAILED'); }
  }));
}
export async function passkeyRegistrationOptions(ctx: UserContext, headers: Headers, name: unknown) {
  return withCritical(async () => {
    const clean = nameOf(name); await passkeySession(ctx, headers, true); assertPasskeyLimit(ctx.userId);
    return getRuntime().auth.api.generatePasskeyRegistrationOptions({ headers, query: { name: clean } });
  });
}
export async function verifyOwnPasskey(ctx: UserContext, headers: Headers, name: unknown, response: unknown) {
  return withCritical(async () => {
    const clean = nameOf(name); await passkeySession(ctx, headers, true); assertPasskeyLimit(ctx.userId);
    assertUserVerified(response);
    try { await getRuntime().auth.api.verifyPasskeyRegistration({ headers, body: { response, name: clean } }); }
    catch (error) { if ((error as { body?: { code?: string } }).body?.code === 'PASSKEY_LIMIT') throw error; throw apiError('PASSKEY_FAILED'); }
  });
}
export async function listOwnPasskeys(ctx: UserContext, headers: Headers) {
  await passkeySession(ctx, headers);
  return (await getRuntime().auth.api.listPasskeys({ headers })).map(({ id, name, backedUp, createdAt }) => ({ id, name: name ?? 'Passkey', backedUp, createdAt: createdAt?.toISOString() ?? null }));
}
export async function removePasskey(ctx: UserContext, headers: Headers, id: string) {
  return withCritical(async () => {
    await passkeySession(ctx, headers, true);
    if (!(await listOwnPasskeys(ctx, headers)).some(p => p.id === id)) throw apiError('PASSKEY_FAILED');
    await getRuntime().auth.api.deletePasskey({ headers, body: { id } });
  });
}
