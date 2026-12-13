import { z } from 'zod';
import { COUNTRIES } from './countries';

// Gemeinsam für createAuth und die CLI-Konfiguration, damit Schema und Laufzeit dieselben Felder haben.
export const userAdditionalFields = {
  country: {
    type: 'string',
    required: true,
    input: true,
    validator: { input: z.string().refine(value => COUNTRIES.includes(value), 'country: ISO-3166-1-alpha-2-Code erwartet') },
  },
  locale: {
    type: 'string',
    required: false,
    defaultValue: 'de',
    input: true,
    validator: { input: z.enum(['de', 'en']) },
  },
  role: { type: 'string', required: false, defaultValue: 'user', input: false },
} as const;

export const emailAndPasswordOptions = {
  enabled: true,
  requireEmailVerification: true,
  // Gilt für neue und geänderte Passwörter; bei der Anmeldung prüft Better Auth die Länge nicht, bestehende kürzere bleiben gültig.
  minPasswordLength: 12,
  revokeSessionsOnPasswordReset: true,
} as const;
