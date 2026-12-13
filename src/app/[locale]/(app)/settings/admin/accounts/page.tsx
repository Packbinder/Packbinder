import { getTranslations, setRequestLocale } from 'next-intl/server';
import * as admin from '@/app/_lib/admin-actions';
import { requireAdminPage } from '@/app/_lib/admin-page';
import { AccountList } from '@/components/app/admin-accounts';
import { Section } from '@/components/app/page-header';
import { listUsers } from '@/core/auth/admin';
import type { Locale } from '@/i18n/routing';

/** Unter-Tab „Konten“: Rolle, Passwort setzen, Konto löschen. */
export default async function AdminAccountsPage({ params }: { params: Promise<{ locale: Locale }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const ctx = await requireAdminPage(locale);
  const t = await getTranslations({ locale, namespace: 'admin' });
  return (
    <Section id="accounts" title={t('accounts')} description={t('accountsLead')}>
      <AccountList accounts={await listUsers(ctx)} selfId={ctx.userId} actions={{ setRole: admin.setRoleAction, setPassword: admin.setPasswordAction, remove: admin.deleteAccountAction }} />
    </Section>
  );
}
