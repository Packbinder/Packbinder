'use client';
import { useState } from 'react';
import type { ActionResult } from '@/app/_lib/errors';
import { useRouter } from '@/i18n/navigation';

/**
 * Ein Knopf der Verwaltung ruft eine Server Action: Fehler als Code, bei `UNAUTHORIZED` zur Anmeldung mit Rücksprung,
 * nach Erfolg lädt die Seite ihre Daten neu.
 */
export function useAdminCall() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  async function run<T>(call: () => Promise<ActionResult<T>>, onOk?: (data: T) => void): Promise<boolean> {
    setPending(true); setFailure(null);
    let result: ActionResult<T>;
    try { result = await call(); } catch { result = { ok: false, code: 'unknown' }; }
    setPending(false);
    if (result.ok) { onOk?.(result.data); router.refresh(); return true; }
    if (result.code === 'UNAUTHORIZED') {
      router.replace({ pathname: '/sign-in', query: { next: window.location.pathname + window.location.search, expired: '1' } });
      return false;
    }
    setFailure(result.code);
    return false;
  }
  return { run, pending, failure };
}
