'use client';
import { useEffect } from 'react';
import { useRouter } from '@/i18n/navigation';

export const SETUP_REFRESH_MS = 15_000;

/** Takt des Ladehinweises (Spec Erster Start §1): alle 15 Sekunden neu laden, nur bei sichtbarem Tab; gibt die Stopp-Funktion zurück. */
export function startSetupRefresh(refresh: () => void, doc: { visibilityState: DocumentVisibilityState }): () => void {
  const timer = setInterval(() => { if (doc.visibilityState === 'visible') refresh(); }, SETUP_REFRESH_MS);
  return () => clearInterval(timer);
}

/** Lädt die Übersicht neu, solange die Ersteinrichtung offen ist; der Server bindet sie nur dann ein. */
export function SetupRefresh() {
  const router = useRouter();
  useEffect(() => startSetupRefresh(() => router.refresh(), document), [router]);
  return null;
}
