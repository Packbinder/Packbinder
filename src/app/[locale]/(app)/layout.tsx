import { privacyMode } from '@/app/_lib/privacy';
import { Suspense, type ReactNode } from 'react';
import { requirePageUser } from '@/app/_lib/session';
import { AccountChangedNotice } from '@/components/app/account-changed-notice';
import { FormScopeProvider } from '@/components/app/form-scope';
import { MainShell } from '@/components/app/main-shell';
import { formScope } from '@/core/auth/form-scope';
import { ideasEnabled } from '@/core/ideas/ideas';
import { reviewState } from '@/core/collection/confirm';
import { getRuntime } from '@/core/runtime';
import type { Locale } from '@/i18n/routing';

// Angemeldeter Bereich: ohne Sitzung zur Anmeldung mit Rücksprung; Seiten prüfen die Sitzung zusätzlich selbst.
export default async function AppLayout({ children, params }: { children: ReactNode; params: Promise<{ locale: string }> }) {
  // Die Sprache prüft schon das Layout darüber (`[locale]/layout.tsx`).
  const ctx = await requirePageUser((await params).locale as Locale);
  // Prüfen steht nur im Menü, wenn das Konto mitprüfen darf und in seinen Spielen etwas offen ist (Entscheid Oliver 23.10.2026).
  const review = await reviewState(ctx);
  // Der Link auf die Ideen erscheint in der Fußzeile nur bei eingeschaltetem Schalter (Spec Umzug §4, Plan I2).
  const ideas = ideasEnabled(getRuntime().db);
  // Formularentwürfe im Browser gelten nur für dieses Konto (Kennung ohne Nutzer-ID, Nachbesserung PR #38).
  return (
    <FormScopeProvider scope={await formScope(ctx.userId)}>
      <MainShell privacy={await privacyMode()} review={review.eligible ? review.open : 0} ideas={ideas}><Suspense fallback={null}><AccountChangedNotice /></Suspense>{children}</MainShell>
    </FormScopeProvider>
  );
}
