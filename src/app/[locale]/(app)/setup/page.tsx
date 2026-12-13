import { getTranslations, setRequestLocale } from 'next-intl/server';
import { redirect } from 'next/navigation';
import { completeSetupAction } from '@/app/_lib/admin-actions';
import { requireAdminPage } from '@/app/_lib/admin-page';
import { SetupWizard } from '@/components/app/setup-wizard';
import { countryOptions } from '@/components/app/settings-panels';
import { gameModules } from '@/core/modules/games';
import { mailConfigured } from '@/core/config';
import { getRuntime } from '@/core/runtime';
import { currencyChoices } from '@/core/pricing/currency';
import { setupStatus } from '@/core/setup/state';
import { pick } from '@/app/_lib/collection-data';
import type { Locale } from '@/i18n/routing';

/**
 * Ersteinrichtung (Plan Preise T3.2, Spec §6): frische Instanz ohne `setup_completed_at`, nur Admin (sonst 404).
 * Sprache und Land → Spiele → Preisumfang (mit erwarteter Größe aus `priceSize` der Spielmodule) → Registrierung und
 * Bestätigungsregel → Zusammenfassung. Nach dem Abschluss (auch `SETUP_DONE` bei parallelem Abschluss) leitet die App
 * zur Übersicht.
 */
export default async function SetupPage({ params }: { params: Promise<{ locale: Locale }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const { db, config } = getRuntime();
  await requireAdminPage(locale);
  // Ein Aufruf nach dem Abschluss leitet zur Übersicht, nie doppelt abschließen.
  if (setupStatus(db).completedAt) redirect('/');
  const t = await getTranslations({ locale, namespace: 'setup' });
  const games = gameModules()
    .map(g => ({ id: g.manifest.id, name: pick(g.manifest.names, locale), kind: g.manifest.kind, initial: g.manifest.priceSize?.initial ?? null, perYear: g.manifest.priceSize?.perYear ?? null }))
    .sort((a, b) => a.name.localeCompare(b.name, locale));
  return (
    <>
      <div className="mb-6">
        <h1 className="text-title font-semibold tracking-tight md:text-title">{t('title')}</h1>
        <p className="mt-1 text-small text-muted-foreground">{t('lead')}</p>
      </div>
      <SetupWizard mailReady={mailConfigured(config)} locale={locale} games={games} countries={countryOptions(locale)} currencyChoices={currencyChoices(db, { anyGame: true })} action={completeSetupAction} />
    </>
  );
}
