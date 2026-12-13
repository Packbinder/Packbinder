import { eq } from 'drizzle-orm';
import { assertAdmin } from '../auth/admin';
import { updateAccountProfileSync } from '../auth/profile';
import { setRegistrationOpenSync } from '../auth/policy';
import type { UserContext } from '../auth/types';
import { fail } from '../collection/rules';
import { catalogGame } from '../db/schema/catalog';
import { runInTransaction } from '../db/tx';
import { gameModules } from '../modules/games';
import { PRICE_PROFILES, setPriceProfileSync, type PriceProfile } from '../pricing/visibility';
import { getRuntime } from '../runtime';
import { setAccountCurrenciesSync } from '../pricing/currency';
import { setConfirmationSettingsSync } from '../settings';
import { setImagesEnabledSync } from '../images/settings';
import { BOOTSTRAP_JOB } from './bootstrap';
import { bootstrapState, clearProfileNotice, clearSetupMeta, SETUP_KEYS, setupStatus, writeSetupMeta } from './state';

/**
 * Wahl im Assistenten (Spec Preise §6, Plan T3.2): Sprache und Land des Admin-Kontos, eingeschaltete Spiele (genau diese),
 * Preisumfang, Registrierung und Bestätigungsregel, dazu die Währungen des Admin-Kontos (Teil 4).
 */
export type SetupChoices = {
  language: 'de' | 'en'; country: string; games: string[]; profile: PriceProfile;
  registrationOpen: boolean; confirmMinAgeDays: number; confirmMinEntries: number;
  /** Währungen des Admin-Kontos (Schritt 1, Spec Preise §7.7), geordnet; nur angebotene (nach den gewählten Spielen). Ohne: Vorbelegung nach Land. */
  currencies?: string[];
  /** Bilder an (Spec Bilder B2, Schritt Spiele/Preise); Vorauswahl und Standard: keine Bilder. */
  images?: boolean;
};

const count = (value: unknown) => { if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > 100000) fail('INVALID_NUMBER'); return value; };
function checkGames(value: unknown): string[] {
  if (!Array.isArray(value) || value.some(id => typeof id !== 'string') || new Set(value).size !== value.length) fail('BAD_REQUEST');
  const known = new Set(gameModules().map(g => g.manifest.id));
  if (value.some(id => !known.has(id))) fail('UNKNOWN_GAME');
  return value;
}

/**
 * Abschluss der Ersteinrichtung, nur Admin. Eine `BEGIN IMMEDIATE`-Transaktion prüft, dass `setup_completed_at` noch fehlt,
 * speichert alle Einstellungen, setzt den Marker und `setup_bootstrap = pending`; danach startet der Bootstrap. Ist der
 * Marker schon gesetzt (zweiter oder gleichzeitiger Abschluss), wirft sie `SETUP_DONE` und ändert nichts; die Oberfläche
 * leitet dann zur Verwaltung. `null` heißt Abbrechen: nur Marker und Bootstrap, alle Einstellungen bleiben bei den Standards.
 */
export async function completeSetup(admin: UserContext, choices: SetupChoices | null): Promise<{ completedAt: string }> {
  const { db, scheduler } = getRuntime();
  const completedAt = new Date().toISOString();
  runInTransaction(db, tx => {
    assertAdmin(tx, admin);
    if (setupStatus(tx).completedAt) fail('SETUP_DONE');
    if (choices) {
      if (!(PRICE_PROFILES as readonly unknown[]).includes(choices.profile)) fail('BAD_REQUEST');
      if (typeof choices.registrationOpen !== 'boolean') fail('BAD_REQUEST');
      const games = new Set(checkGames(choices.games));
      const rule = { confirmMinAgeDays: count(choices.confirmMinAgeDays), confirmMinEntries: count(choices.confirmMinEntries) };
      updateAccountProfileSync(tx, admin, { country: choices.country, language: choices.language });
      setPriceProfileSync(tx, choices.profile);
      for (const game of gameModules()) tx.update(catalogGame).set({ enabled: games.has(game.manifest.id), updatedAt: completedAt }).where(eq(catalogGame.id, game.manifest.id)).run();
      setRegistrationOpenSync(tx, choices.registrationOpen);
      setConfirmationSettingsSync(tx, rule);
      if (choices.images !== undefined) setImagesEnabledSync(tx, choices.images);
      // Nach den Spielen: angeboten sind nur Währungen mit einer eingeschalteten Quelle für ein gewähltes Spiel.
      if (choices.currencies !== undefined) setAccountCurrenciesSync({ ...admin, db: tx }, choices.currencies);
    }
    writeSetupMeta(tx, SETUP_KEYS.completedAt, completedAt);
    writeSetupMeta(tx, SETUP_KEYS.bootstrap, 'pending');
    clearSetupMeta(tx, SETUP_KEYS.catalogAt, SETUP_KEYS.error);
    clearProfileNotice(tx);
  });
  void scheduler.runNow(BOOTSTRAP_JOB);
  return { completedAt };
}

/** Verwaltung: gescheiterten (oder offenen, nicht laufenden) Bootstrap erneut starten. Läuft er schon, `CONFLICT`. */
export async function retrySetupBootstrap(admin: UserContext): Promise<Record<string, never>> {
  const { db, scheduler } = getRuntime();
  runInTransaction(db, tx => {
    assertAdmin(tx, admin);
    const state = bootstrapState(tx);
    if (state !== 'failed' && state !== 'pending') fail('CONFLICT');
    writeSetupMeta(tx, SETUP_KEYS.bootstrap, 'pending'); clearSetupMeta(tx, SETUP_KEYS.error);
  });
  void scheduler.runNow(BOOTSTRAP_JOB);
  return {};
}

/** Verwaltung: bestehende Instanz bestätigt ihr Profil (Hinweis „Neu: Preisumfang wählen“ entfällt). */
export async function confirmPriceProfile(admin: UserContext): Promise<void> {
  const { db } = getRuntime();
  runInTransaction(db, tx => { assertAdmin(tx, admin); clearProfileNotice(tx); });
}
