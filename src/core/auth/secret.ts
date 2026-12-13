import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Config } from '../config';

export class AuthSecretUnreadableError extends Error {
  constructor(path: string) {
    super(`${path} ist nicht lesbar oder leer: Datei prüfen oder BETTER_AUTH_SECRET setzen`);
    this.name = 'AuthSecretUnreadableError';
  }
}

// Umgebung vor Datei. Fehlt beides, erzeugt der erste Start das Geheimnis und behält es im Datenordner.
export async function resolveAuthSecret(config: Config): Promise<string> {
  if (config.authSecret) return config.authSecret;
  const path = join(config.dataDir, 'auth-secret');
  try {
    writeFileSync(path, randomBytes(32).toString('base64url'), { mode: 0o600, flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  let secret: string;
  try {
    secret = readFileSync(path, 'utf8').trim();
  } catch {
    throw new AuthSecretUnreadableError(path);
  }
  if (!secret) throw new AuthSecretUnreadableError(path);
  return secret;
}
