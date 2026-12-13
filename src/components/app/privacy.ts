'use client';
import { useSyncExternalStore } from 'react';

// Privatmodus (Spec Privatmodus §3): je Gerät als Cookie, das Layout setzt daraus `data-privacy`. Ein Sichtschutz, keine Sicherheit.
const YEAR = 365 * 24 * 60 * 60;
export const privacyCookie = (on: boolean) => `pb-privacy=${on ? '1' : ''}; Path=/; Max-Age=${on ? YEAR : 0}; SameSite=Lax`;
const ATTRIBUTE = 'data-privacy';

export function setPrivacy(on: boolean): void {
  document.cookie = privacyCookie(on);
  document.documentElement.toggleAttribute(ATTRIBUTE, on);
}
function subscribe(change: () => void) {
  const observer = new MutationObserver(change);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: [ATTRIBUTE] });
  return () => observer.disconnect();
}
/** Ob der Privatmodus gerade an ist, für alles, was CSS nicht verdecken kann (Diagramme); `initial`: Stand des Cookies beim Rendern auf dem Server. */
export function usePrivacyMode(initial = false): boolean {
  return useSyncExternalStore(subscribe, () => document.documentElement.hasAttribute(ATTRIBUTE), () => initial);
}
