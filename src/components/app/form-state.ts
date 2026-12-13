// Formularinhalt über sessionStorage halten: beim Sprachwechsel und wenn die Sitzung beim Speichern abgelaufen ist.
// Passwörter und Dateien werden nie gespeichert: Felder mit `data-no-persist` (jedes Passwortfeld, auch wenn es gerade als
// Text angezeigt wird) und Felder vom Typ password/file bleiben draußen. Ein gespeicherter Stand wird beim nächsten
// Laden genau einmal eingesetzt, und nur für dasselbe Konto: Jeder Entwurf trägt die Kontokennung (`formScope`, ohne
// Nutzer-ID); ein Entwurf eines anderen Kontos oder ohne Kennung wird verworfen (Nachbesserung PR #38).
// Seiten ohne Konto (Anmeldung) nutzen die leere Kennung.
export const PERSIST_EVENT = 'packbinder:persist-forms';
const key = (id: string) => `packbinder:form:${id}`;
type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

export function wrapDraft(scope: string, values: unknown): string {
  return JSON.stringify({ scope, values });
}

export function unwrapDraft(raw: string | null, scope: string): Record<string, unknown> | null {
  if (!raw) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return null; }
  if (!parsed || typeof parsed !== 'object' || (parsed as { scope?: unknown }).scope !== scope) return null;
  const values = (parsed as { values?: unknown }).values;
  return values && typeof values === 'object' && !Array.isArray(values) ? values as Record<string, unknown> : null;
}

function fields(form: HTMLFormElement): Field[] {
  return [...form.elements].filter((el): el is Field =>
    (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) && !!el.name
    && !('noPersist' in el.dataset)
    && !(el instanceof HTMLInputElement && ['password', 'file', 'hidden', 'submit', 'button'].includes(el.type)));
}

/** Einen Stand als Werte halten (Formulare mit eigenem Zustand). */
export function saveDraft(id: string, scope: string, values: object): void {
  try { sessionStorage.setItem(key(id), wrapDraft(scope, values)); } catch { /* Speicher voll oder gesperrt: nichts zu halten */ }
}

/**
 * Einen gehaltenen Stand dieses Kontos lesen, ohne ihn zu verbrauchen (für Startwerte im Render; React darf einen Render
 * verwerfen und wiederholen). Fremde oder kaputte Stände werden gelöscht. Verbraucht wird er mit `clearForm` nach dem
 * Einhängen.
 */
export function peekDraft(id: string, scope: string): Record<string, unknown> | null {
  try {
    const raw = sessionStorage.getItem(key(id));
    const values = unwrapDraft(raw, scope);
    if (raw !== null && !values) sessionStorage.removeItem(key(id));
    return values;
  } catch { return null; }
}

/** Einen gehaltenen Stand genau einmal nehmen; fremde oder kaputte Stände werden dabei gelöscht. */
export function takeDraft(id: string, scope: string): Record<string, unknown> | null {
  let raw: string | null = null;
  try { raw = sessionStorage.getItem(key(id)); sessionStorage.removeItem(key(id)); } catch { return null; }
  return unwrapDraft(raw, scope);
}

export function saveForm(form: HTMLFormElement, id: string, scope: string): void {
  const values: Record<string, string | boolean> = {};
  for (const el of fields(form)) {
    if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
      if (el.type === 'checkbox') values[el.name] = el.checked;
      else if (el.checked) values[el.name] = el.value;
    } else values[el.name] = el.value;
  }
  saveDraft(id, scope, values);
}

export function restoreForm(form: HTMLFormElement, id: string, scope: string): boolean {
  const values = takeDraft(id, scope);
  if (!values) return false;
  for (const el of fields(form)) {
    if (!(el.name in values)) continue;
    const v = values[el.name];
    if (el instanceof HTMLInputElement && el.type === 'checkbox') el.checked = v === true;
    else if (el instanceof HTMLInputElement && el.type === 'radio') el.checked = el.value === v;
    else if (typeof v === 'string') el.value = v;
  }
  return true;
}

/** Liegt ein gespeicherter Stand dieses Kontos für dieses Formular vor (ohne ihn zu verbrauchen)? Fremde werden gelöscht. */
export function hasSavedForm(id: string, scope: string): boolean {
  try {
    const raw = sessionStorage.getItem(key(id));
    if (raw === null) return false;
    if (unwrapDraft(raw, scope)) return true;
    sessionStorage.removeItem(key(id));
    return false;
  } catch { return false; }
}

export function clearForm(id: string): void {
  try { sessionStorage.removeItem(key(id)); } catch { /* nichts zu tun */ }
}

/** Verwirft alle Entwürfe (sessionStorage) und alle letzten Werte (localStorage) dieses Browsers (Kontowechsel). */
export function discardBrowserDrafts(): void {
  const drop = (storage: Storage, prefix: string) => {
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) { const k = storage.key(i); if (k?.startsWith(prefix)) keys.push(k); }
    for (const k of keys) storage.removeItem(k);
  };
  try { drop(sessionStorage, 'packbinder:form:'); } catch { /* nichts zu verwerfen */ }
  try { drop(localStorage, 'packbinder:last:'); } catch { /* nichts zu verwerfen */ }
}
