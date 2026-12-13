'use server';
import { headers } from 'next/headers';
import { listOwnPasskeys, passkeyRegistrationOptions, removePasskey, verifyOwnPasskey } from '@/core/auth/passkey';
import { userAction } from './action';
export const listPasskeys = userAction(async ctx => listOwnPasskeys(ctx, await headers()));
export const registerPasskeyOptions = userAction(async (ctx, name: string) => passkeyRegistrationOptions(ctx, await headers(), name));
export const registerPasskey = userAction(async (ctx, name: string, response: unknown) => {
  await verifyOwnPasskey(ctx, await headers(), name, response); return {};
});
export const deletePasskey = userAction(async (ctx, id: string) => {
  await removePasskey(ctx, await headers(), id); return {};
});
