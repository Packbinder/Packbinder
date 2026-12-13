import { randomInt, timingSafeEqual } from 'node:crypto';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Config } from '../config';
import type { Db } from '../db/client';

/**
 * Einrichtungscode für das erste Konto (Spec Erster Start §2): Auf einer leeren Instanz braucht die öffentliche Registrierung den Code aus
 * `DATA_DIR/setup-code`; sonst würde Admin, wer zuerst kommt. Geprüft wird im Registrierungsabschnitt (`policy.ts`), verbraucht nach der
 * vollständig gelungenen Registrierung.
 */
export const SETUP_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const LENGTH = 12;
const VALID = new RegExp(`^[${SETUP_CODE_ALPHABET}]{${LENGTH}}$`);

export class SetupCodeUnreadableError extends Error {
  constructor(path: string) {
    super(`${path} ist nicht lesbar oder ungültig: Datei löschen, der nächste Start legt einen neuen Code an`);
    this.name = 'SetupCodeUnreadableError';
  }
}

export const setupCodePath = (config: Config): string => join(config.dataDir, 'setup-code');
const normalize = (input: string): string => input.toUpperCase().replace(/[\s-]/g, '');
const format = (code: string): string => code.match(/.{4}/g)!.join('-');

/** Code aus der Datei in Vierergruppen; `null` ohne Datei, `SetupCodeUnreadableError` bei nicht lesbarer oder ungültiger Datei. */
export function readSetupCode(config: Config): string | null {
  const path = setupCodePath(config);
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new SetupCodeUnreadableError(path);
  }
  const code = normalize(raw);
  if (!VALID.test(code)) throw new SetupCodeUnreadableError(path);
  return format(code);
}

/** Beim Start: leere Instanz legt den Code an (0600, wie `auth-secret`) oder liest ihn; mit Konten wird eine alte Datei gelöscht. */
export function ensureSetupCode(config: Config, db: Db): string | null {
  const path = setupCodePath(config);
  if ((db.$client.prepare('SELECT count(*) AS n FROM user').get() as { n: number }).n > 0) {
    rmSync(path, { force: true });
    return null;
  }
  const fresh = Array.from({ length: LENGTH }, () => SETUP_CODE_ALPHABET[randomInt(SETUP_CODE_ALPHABET.length)]).join('');
  try {
    writeFileSync(path, `${format(fresh)}\n`, { mode: 0o600, flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  return readSetupCode(config);
}

/** Passt die Eingabe zur Datei? Fehlende, nicht lesbare oder ungültige Datei zählt als falsch. */
export function checkSetupCode(config: Config, input: string | null | undefined): boolean {
  let stored: string | null;
  try { stored = readSetupCode(config); } catch { return false; }
  if (!stored || typeof input !== 'string') return false;
  const a = Buffer.from(normalize(stored)); const b = Buffer.from(normalize(input));
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Nach dem ersten Konto: Datei weg. Scheitert das Löschen, nur eine Warnung; die Prüfung greift ohnehin nur auf leerer Instanz. */
export function consumeSetupCode(config: Config): void {
  try {
    rmSync(setupCodePath(config), { force: true });
  } catch (error) {
    console.warn(`Packbinder: Einrichtungscode nicht gelöscht (${error instanceof Error ? error.message : 'unbekannter Fehler'})`);
  }
}
