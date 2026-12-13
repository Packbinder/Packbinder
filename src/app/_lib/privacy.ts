import { cookies } from 'next/headers';

/** Privatmodus aus dem Cookie (Spec Privatmodus §3), damit schon der erste Seitenaufruf verdeckt ist. */
export async function privacyMode(): Promise<boolean> {
  try { return (await cookies()).get('pb-privacy')?.value === '1'; } catch { return false; }
}
