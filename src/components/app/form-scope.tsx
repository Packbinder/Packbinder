'use client';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { discardBrowserDrafts } from './form-state';

// Kontokennung für Formularentwürfe und Server Actions (`formScope` aus dem Server-Kontext); ohne Anmeldung leer.
const FormScope = createContext('');

export function accountSwitched(first: string, current: string): boolean {
  return first !== current;
}

/**
 * Stellt die Kennung bereit und wacht über sie (Nachbesserung PR #38): Liefert ein späterer Server-Render (Refresh,
 * Navigation) eine andere Kennung als die erste Seite dieses Tabs, verwirft der Tab Entwürfe und letzte Werte und lädt
 * hart neu, damit kein React-Zustand des alten Kontos überlebt.
 */
export function FormScopeProvider({ scope, children }: { scope: string; children: ReactNode }) {
  const [first] = useState(scope);
  useEffect(() => {
    if (!accountSwitched(first, scope)) return;
    discardBrowserDrafts();
    window.location.reload();
  }, [first, scope]);
  return <FormScope.Provider value={scope}>{children}</FormScope.Provider>;
}

/** Kennung, mit der dieser Baustein eingehängt wurde; spätere Änderungen übernimmt er nie (Actions senden sie). */
export function useFormScope(): string {
  const [origin] = useState(useContext(FormScope));
  return origin;
}
