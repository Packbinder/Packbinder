import { eq, inArray } from 'drizzle-orm';
import type { Db } from '../db/client';
import { instanceMeta } from '../db/schema/meta';

// Ersteinrichtung (Spec Preise §6) in `instance_meta`. `setup_completed_at` fehlt, bis der Assistent abschließt (oder abbricht);
// bestehende Instanzen bekommen ihn mit der Migration `0013_setup_marker`. `setup_bootstrap` ist die offene Kette
// catalog-sync → price-sync. `setup_bootstrap_catalog_at` merkt, dass catalog-sync in dieser Kette schon fachlich erfolgreich war
// (Fortsetzen mit price-sync); `setup_bootstrap_error` beschreibt den letzten Fehlschlag.
export const SETUP_KEYS = {
  completedAt: 'setup_completed_at', bootstrap: 'setup_bootstrap', catalogAt: 'setup_bootstrap_catalog_at',
  error: 'setup_bootstrap_error', profileNotice: 'setup_profile_notice',
} as const;
export const BOOTSTRAP_STATES = ['pending', 'running', 'done', 'failed'] as const;
export type BootstrapState = typeof BOOTSTRAP_STATES[number];
export type BootstrapError = { code: string; step: 'catalog' | 'prices'; at: string };
export type SetupStatus = { completedAt: string | null; bootstrap: BootstrapState | null; error: BootstrapError | null; profileNotice: boolean };

const read = (db: Db, key: string) => db.select().from(instanceMeta).where(eq(instanceMeta.key, key)).get()?.value;
export function writeSetupMeta(db: Db, key: string, value: string): void {
  db.insert(instanceMeta).values({ key, value }).onConflictDoUpdate({ target: instanceMeta.key, set: { value } }).run();
}
export function clearSetupMeta(db: Db, ...keys: string[]): void { db.delete(instanceMeta).where(inArray(instanceMeta.key, keys)).run(); }

export function bootstrapState(db: Db): BootstrapState | null {
  const value = read(db, SETUP_KEYS.bootstrap);
  return (BOOTSTRAP_STATES as readonly (string | undefined)[]).includes(value) ? value as BootstrapState : null;
}
/** Offen heißt: noch abzuarbeiten, auch nach Absturz oder Neustart mitten im Lauf. */
export const bootstrapOpen = (db: Db) => { const state = bootstrapState(db); return state === 'pending' || state === 'running'; };

export const catalogStepDone = (db: Db) => read(db, SETUP_KEYS.catalogAt) !== undefined;

/** Lesen für Assistent (T3.2), Weiterleitung und Verwaltung. */
export function setupStatus(db: Db): SetupStatus {
  let error: BootstrapError | null = null;
  try { error = JSON.parse(read(db, SETUP_KEYS.error) ?? 'null') as BootstrapError | null; } catch { error = null; }
  return { completedAt: read(db, SETUP_KEYS.completedAt) ?? null, bootstrap: bootstrapState(db), error, profileNotice: read(db, SETUP_KEYS.profileNotice) === '1' };
}

/** Hinweis „Neu: Preisumfang wählen“ erledigt; nur innerhalb einer Admin-Transaktion aufrufen. */
export function clearProfileNotice(tx: Db): void { clearSetupMeta(tx, SETUP_KEYS.profileNotice); }
