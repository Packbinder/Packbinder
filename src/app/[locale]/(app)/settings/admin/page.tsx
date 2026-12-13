import { getTranslations, setRequestLocale } from 'next-intl/server';
import * as admin from '@/app/_lib/admin-actions';
import { gameNameIn, requireAdminPage } from '@/app/_lib/admin-page';
import { AdminCurrencies, AdminSwitches, ConfirmationRuleForm, LegalTextsForm, OutlierThresholdForm, RegistrationLimitForm, RegistrationSwitch } from '@/components/app/admin-instance';
import { CatalogPackageStatus } from '@/components/app/admin-package';
import { AdminImages } from '@/components/app/admin-images';
import { imageAdminState } from '@/core/images/admin';
import { photoReplacements } from '@/core/collection/confirm';
import { sharedPhotosAdmin } from '@/core/images/shared';
import { AdminPriceData, PriceProfileForm } from '@/components/app/admin-prices';
import { SetupNotices } from '@/components/app/admin-setup';
import { Section } from '@/components/app/page-header';
import { isRegistrationOpen, registrationLimit } from '@/core/auth/policy';
import { listGames } from '@/core/catalog/admin';
import { lastDownload } from '@/core/catalog/download-state';
import { currentPackageDir, packageFloor } from '@/core/catalog/package-import';
import { gameModules } from '@/core/modules/games';
import { currencyAdminRows } from '@/core/pricing/currency';
import { adminPriceFiles } from '@/core/pricing/admin';
import { priceProfile } from '@/core/pricing/visibility';
import { mailConfigured } from '@/core/config';
import { getRuntime } from '@/core/runtime';
import { setupStatus } from '@/core/setup/state';
import { confirmationSettings, legalTexts, priceOutlierThreshold } from '@/core/settings';
import type { Locale } from '@/i18n/routing';

/** Unter-Tab „Instanz“: Spiele, Katalog-Paket (Plan M6 R1.5), Bilder (Spec Bilder B2), Währungen (Spec Preise §7.7a), Preisdaten, Registrierung und Bestätigungsregel, Rechtstexte. */
export default async function AdminInstancePage({ params }: { params: Promise<{ locale: Locale }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const ctx = await requireAdminPage(locale);
  const t = await getTranslations({ locale, namespace: 'admin' });
  const { db, config } = getRuntime();
  const gameName = gameNameIn(locale);
  const games = (await listGames(ctx)).map(g => ({ id: g.id, name: gameName(g.id), enabled: g.enabled })).sort((a, b) => a.name.localeCompare(b.name, locale));
  const currencies = currencyAdminRows(db).map(row => ({ ...row, games: row.games.map(gameName).sort((a, b) => a.localeCompare(b, locale)) }));
  // Erwartete Größe je Profil aus `priceSize` der eingeschalteten Spiele (wie im Assistenten, Spec Preise §3).
  const enabledGames = new Set(games.filter(g => g.enabled).map(g => g.id));
  const sizes = gameModules().filter(g => enabledGames.has(g.manifest.id) && g.manifest.priceSize).map(g => g.manifest.priceSize!);
  const rule = confirmationSettings(db);
  const prices = await adminPriceFiles(ctx);
  const priceRows = prices.games.map(g => ({ id: g.gameId, name: gameName(g.gameId), bytes: g.bytes, quarantine: g.quarantine })).sort((a, b) => a.name.localeCompare(b.name, locale));
  const setup = setupStatus(db); const profile = priceProfile(db);
  const profileLabel = { hobby: t('profileHobby'), collector: t('profileCollector'), pro: t('profilePro') }[profile];
  const current = config.catalogPackage ? await currentPackageDir({ imageDir: config.catalogPackageDir, dataDir: config.dataDir, keysDir: config.catalogPublicKeys, floor: packageFloor(db) }) : null;
  const blocked = prices.blocked && { name: gameName(prices.blocked.gameId), neededBytes: prices.blocked.neededBytes, freeBytes: prices.blocked.freeBytes };
  return (
    <>
      <SetupNotices bootstrap={{ state: setup.bootstrap, step: setup.error?.step ?? null, code: setup.error?.code ?? null }} profileNotice={setup.profileNotice}
        profile={profileLabel} retry={admin.retrySetupBootstrapAction} keep={admin.confirmPriceProfileAction} />
      {!games.some(g => g.enabled) && (
        <div role="status" className="mt-6 grid gap-1 rounded-xl bg-accent p-4 text-accent-foreground">
          <h2 className="font-semibold">{t('firstRunTitle')}</h2>
          <p className="text-small">{t('firstRunBody')}</p>
        </div>
      )}
      <Section id="games" title={t('games')} description={t('gamesLead')}>
        <AdminSwitches items={games} action={admin.setGameEnabledAction} kind="game" />
      </Section>
      <Section id="catalog" title={t('catalogPackage')} description={t('catalogPackageLead')}>
        <CatalogPackageStatus packageOn={config.catalogPackage} downloadOn={Boolean(config.catalogUrl)} current={current && { version: current.version, origin: current.origin }} download={lastDownload(db)} />
      </Section>
      <Section id="images" title={t('imagesTitle')} description={t('imagesLead')}>
        <AdminImages state={await imageAdminState(ctx)} setEnabled={admin.setImagesEnabledAction} setSource={admin.setImageSourceEnabledAction} remove={admin.deleteCatalogImagesAction}
          replacements={await photoReplacements(ctx)} decideReplacement={admin.decidePhotoReplacementAction} shared={await sharedPhotosAdmin(ctx)} removeShared={admin.removeSharedPhotoAction} />
      </Section>
      <Section id="currencies" title={t('currencies')} description={t('currenciesLead')}>
        <AdminCurrencies rows={currencies} action={admin.setSourceEnabledAction} />
      </Section>
      <Section id="prices" title={t('prices')} description={t('pricesLead')}>
        <PriceProfileForm profile={profile} sizes={sizes} preview={admin.previewPriceProfileAction} change={admin.changePriceProfileAction} />
        <AdminPriceData rows={priceRows} blocked={blocked} action={admin.deleteGamePricesAction} />
        <OutlierThresholdForm threshold={priceOutlierThreshold(db)} action={admin.savePriceOutlierAction} />
      </Section>
      <Section id="access" title={t('accessTitle')} description={t('ruleLead')}>
        <RegistrationLimitForm limit={registrationLimit(db)} action={admin.saveRegistrationLimitAction} />
        <RegistrationSwitch mailReady={mailConfigured(config)} open={await isRegistrationOpen(db, config)} action={admin.setRegistrationAction} />
        <ConfirmationRuleForm minAgeDays={rule.confirmMinAgeDays} minEntries={rule.confirmMinEntries} action={admin.saveConfirmationRuleAction} />
      </Section>
      <Section id="legal" title={t('legal')} description={t('legalLead')}>
        <LegalTextsForm texts={legalTexts()} action={admin.saveLegalTextsAction} />
      </Section>
    </>
  );
}
