'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { ActionFailure, ActionResult } from '@/app/_lib/errors';
import { useRouter } from '@/i18n/navigation';
import { useFormScope } from './form-scope';
import { clearForm, PERSIST_EVENT, restoreForm, saveForm } from './form-state';

/** Hält den Inhalt des Formulars über Sprachwechsel (`PERSIST_EVENT`) und setzt einen gespeicherten Stand einmal ein. */
export function usePersistentForm(id: string) {
  const formRef = useRef<HTMLFormElement>(null);
  const scope = useFormScope();
  useEffect(() => {
    const form = formRef.current;
    if (form) restoreForm(form, id, scope);
    const persist = () => { if (formRef.current) saveForm(formRef.current, id, scope); };
    window.addEventListener(PERSIST_EVENT, persist);
    return () => window.removeEventListener(PERSIST_EVENT, persist);
  }, [id, scope]);
  return formRef;
}

/** Ein Feld-Code, dessen Feld dieses Formular nicht hat, wird zur allgemeinen Meldung (sonst bliebe er unsichtbar). */
export function visibleFailure(failure: ActionFailure, hasField: (name: string) => boolean): ActionFailure {
  if (!failure.field || hasField(failure.field)) return failure;
  return { ok: false, code: failure.code, ...(failure.details ? { details: failure.details } : {}) };
}

/**
 * Formular an einer Server Action (Plan M5, A3): Fehler als Code, Inhalt über Sprachwechsel und abgelaufene Sitzung hinweg.
 * Bei `UNAUTHORIZED` wird der Inhalt gehalten und zur Anmeldung mit Rücksprung weitergeleitet.
 */
export function useActionForm<T>(id: string, action: (data: FormData) => Promise<ActionResult<T>>, onSuccess?: (data: T, form: HTMLFormElement) => void) {
  const formRef = usePersistentForm(id);
  const scope = useFormScope();
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<ActionFailure | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setPending(true);
    setFailure(null);
    let result: ActionResult<T>;
    try { result = await action(new FormData(form)); }
    catch { result = { ok: false, code: 'unknown' }; }
    if (result.ok) {
      clearForm(id);
      setPending(false);
      onSuccess?.(result.data, form);
      return;
    }
    if (result.code === 'UNAUTHORIZED') {
      saveForm(form, id, scope);
      router.replace({ pathname: '/sign-in', query: { next: window.location.pathname + window.location.search, expired: '1' } });
      return;
    }
    setPending(false);
    const shown = visibleFailure(result, name => !!form.elements.namedItem(name));
    setFailure(shown);
    // Fokus auf das Feld des Fehlers, sonst auf die Meldung (Barrierefreiheit).
    const target = (shown.field && form.elements.namedItem(shown.field)) as HTMLElement | null;
    (target ?? form.querySelector<HTMLElement>('[role="alert"]'))?.focus();
  }

  return { formRef, onSubmit, pending, failure };
}
