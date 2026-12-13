'use client';
import { useSearchParams } from 'next/navigation';
import { FormAlert } from './form-alert';
import { ACCOUNT_CHANGED_PARAM } from './scoped-action';

/** Hinweis nach dem Neuladen wegen `ACCOUNT_CHANGED`: Das Formular gehörte zu einem anderen Konto, nichts wurde gespeichert. */
export function AccountChangedNotice() {
  const params = useSearchParams();
  if (params.get(ACCOUNT_CHANGED_PARAM) !== '1') return null;
  return <div className="mb-4"><FormAlert code="ACCOUNT_CHANGED" /></div>;
}
