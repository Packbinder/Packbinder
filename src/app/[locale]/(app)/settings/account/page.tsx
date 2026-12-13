import { passkeySession, listOwnPasskeys } from '@/core/auth/passkey';
import { deletePasskey, registerPasskey, registerPasskeyOptions } from '@/app/_lib/passkey-actions';
import { PasskeySettings } from '@/components/app/passkey-settings';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { changePassword, deleteOwnAccount, saveAccountProfile, saveMonthlyReportAction, savePriceAlertSettingsAction, saveValueRulesAction } from '@/app/_lib/account-actions';
import { signOut } from '@/app/_lib/auth-actions';
import { requirePageUser, sessionHeaders } from '@/app/_lib/session';
import { AccountForm } from '@/components/app/account-form';
import { DeleteAccountForm, PasswordForm } from '@/components/app/account-settings';
import { SignOutButton } from '@/components/app/auth-forms';
import { LegalLinks } from '@/components/app/legal-links';
import { MonthlyReportForm } from '@/components/app/monthly-report-form';
import { PriceAlertsForm } from '@/components/app/price-alerts-form';
import { countryOptions, Panel } from '@/components/app/settings-panels';
import { ValueRulesForm } from '@/components/app/value-rules-form';
import { accountProfile } from '@/core/auth/profile';
import { getPriceAlertSettings } from '@/core/pricing/alerts';
import { getMonthlyReport } from '@/core/pricing/monthly-report';
import { accountCurrencies, currencyChoices } from '@/core/pricing/currency';
import { getValueRules } from '@/core/pricing/value-rules';
import { getRuntime } from '@/core/runtime';
import type { Locale } from '@/i18n/routing';

// Tab „Konto“: Bewertung (Spec Abschlag §3), Preis-Hinweise (Spec Preis-Hinweise §1), Monatsbericht per Mail (Spec Monatsbericht §2.1), Land, Sprache und Währung (Speichern einer anderen Sprache führt auf diese Seite in der neuen Sprache), Passwort,
// Abmelden und Konto löschen; dazu Impressum und Datenschutz.
export default async function AccountPage({ params }: { params: Promise<{ locale: Locale }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const ctx = await requirePageUser(locale);
  const profile = await accountProfile(ctx);
  const source = await sessionHeaders();
  const session = await passkeySession(ctx, source);
  const freshUntil = session.freshUntil;
  const t = await getTranslations({ locale, namespace: 'settings' });
  return (
    <div className="grid gap-4">
      <AccountForm action={saveAccountProfile} country={profile.country} language={profile.language} countries={countryOptions(locale)}
        currencies={await accountCurrencies(ctx)} currencyChoices={currencyChoices(getRuntime().db)} />
      <ValueRulesForm action={saveValueRulesAction} rules={await getValueRules(ctx)} />
      <PriceAlertsForm action={savePriceAlertSettingsAction} settings={await getPriceAlertSettings(ctx)} />
      <MonthlyReportForm action={saveMonthlyReportAction} on={(await getMonthlyReport(ctx)).on} mail={getRuntime().sendMail !== null} />
      <PasskeySettings keys={await listOwnPasskeys(ctx, source)} freshUntil={freshUntil} initiallyFresh={session.fresh} actions={{ options: registerPasskeyOptions, verify: registerPasskey, remove: deletePasskey, signOut }} />
      <PasswordForm action={changePassword} />
      <Panel title={t('session')} description={t('sessionBody')}><div><SignOutButton action={signOut} /></div></Panel>
      <DeleteAccountForm action={deleteOwnAccount} />
      <LegalLinks />
    </div>
  );
}
