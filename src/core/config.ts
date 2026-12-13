import { resolve } from 'node:path';
import { z } from 'zod';
import { version } from '../../package.json';

export class ConfigError extends Error {
  constructor(public readonly variable: string, public readonly allowed: string) {
    super(`${variable}: erlaubt sind ${allowed}`);
    this.name = 'ConfigError';
  }
}

/** SMTP-Server statt Resend (Spec SMTP §2.1): nur die geprüften Felder, nie die URL. `requireTLS` bei `smtp://` ohne `SMTP_INSECURE`. */
export type SmtpConfig = { host: string; port: number; secure: boolean; requireTLS: boolean; user: string | null; pass: string | null };

export type Config = {
  dataDir: string;
  port: number;
  hostname: string;
  baseUrl: string;
  registrationOpen: boolean;
  resendApiKey: string | null;
  mailFrom: string | null;
  /** `null` ohne `SMTP_URL`; sonst gehen alle Mails über diesen Server (genau ein Mailweg). */
  smtp: SmtpConfig | null;
  signupLimitPerHour: number;
  entryLimitPerHour: number;
  productLimitPerHour: number;
  confirmLimitPerHour: number;
  /** Eigene Fotos je Konto und Stunde (Spec Bilder B4). */
  photoLimitPerHour: number;
  priceMaxAgeDays: number;
  restoreMaxBytes: number;
  /** Header mit der Clientadresse, dem der Betreiber traut (etwa `cf-connecting-ip`); `null`: Better Auths Verhalten. */
  trustedIpHeader: string | null;
  authSecret: string | null;
  catalogUpdate: boolean;
  catalogPackage: boolean;
  catalogPackageDir: string;
  catalogPublicKeys: string;
  /** Basis für den Paket-Download mit Schrägstrich am Ende; `null` bei `CATALOG_URL=off`. */
  catalogUrl: string | null;
  /** Obergrenze des Bildspeichers `DATA_DIR/images/catalog/` in MB; `null` = keine (Spec Bilder B2, Entscheid Oliver). */
  imageCacheMaxMb: number | null;
  /** Fallen auf dem Datenträger von `DATA_DIR` weniger MB frei, stoppen Bilddownloads (Spec Bilder B2). */
  imageMinFreeMb: number;
  /** Neutraler Bildspiegel nach Packbinder-ID (Spec Bilder B1d (3)): Basis mit `/` am Ende und Bearer-Token; ohne beide aus. */
  imageMirror: { url: string; token: string } | null;
  timezone: string;
  migrationsDir: string;
  workerDir: string;
  version: string;
};

export function loadConfig(env: Record<string, string | undefined>): Config {
  function read<T>(name: string, schema: z.ZodType<T>, fallback: string, allowed: string): T {
    const result = schema.safeParse(env[name] ?? fallback);
    if (!result.success) throw new ConfigError(name, allowed);
    return result.data;
  }
  const port = read('PORT', z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(1).max(65535)), '3000', 'ganze Zahlen von 1 bis 65535');
  const boolean = (name: string, fallback: string) => read(name, z.enum(['true', 'false']).transform(v => v === 'true'), fallback, 'true oder false');
  const timezone = read('TZ', z.string().refine(value => {
    try { new Intl.DateTimeFormat(undefined, { timeZone: value }); return true; }
    catch { return false; }
  }), 'Europe/Berlin', 'gültige IANA-Zeitzonen (z. B. Europe/Berlin oder UTC)');
  const nonempty = z.string().min(1);
  const resendApiKey = env.RESEND_API_KEY || null;
  const mailFrom = env.MAIL_FROM || null;
  const smtpInsecure = boolean('SMTP_INSECURE', 'false');
  const smtp = env.SMTP_URL ? parseSmtpUrl(env.SMTP_URL, smtpInsecure) : null;
  if (smtp && resendApiKey) throw new ConfigError('SMTP_URL', 'leer, wenn RESEND_API_KEY gesetzt ist (genau ein Mailweg)');
  if ((resendApiKey || smtp) && !mailFrom) throw new ConfigError('MAIL_FROM', 'Absenderadressen (Pflicht, wenn RESEND_API_KEY oder SMTP_URL gesetzt ist)');
  // https überall, http nur auf Loopback (lokaler Testserver); keine Zugangsdaten, Query oder Fragment in der Basis.
  const catalogUrl = read('CATALOG_URL', z.union([z.literal('off').transform(() => null), z.string().transform((value, ctx) => {
    let url: URL; try { url = new URL(value); } catch { ctx.addIssue({ code: 'custom', message: 'url' }); return z.NEVER; }
    const loopback = url.hostname === 'localhost' || url.hostname === '[::1]' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(url.hostname);
    if (!(url.protocol === 'https:' || (url.protocol === 'http:' && loopback)) || url.username || url.password || url.search || url.hash) { ctx.addIssue({ code: 'custom', message: 'url' }); return z.NEVER; }
    return url.href.endsWith('/') ? url.href : `${url.href}/`;
  })]), 'https://data.packbinder.com/catalog/v1/', 'off, HTTPS-URLs oder http:// nur auf Loopback');
  // Bildspiegel: nur mit URL und Token (https; http nur auf Loopback für Tests), sonst aus.
  const mirrorUrl = read('IMAGE_MIRROR_URL', z.union([z.literal('').transform(() => null), z.string().transform((value, ctx) => {
    let url: URL; try { url = new URL(value); } catch { ctx.addIssue({ code: 'custom', message: 'url' }); return z.NEVER; }
    const loopback = url.hostname === 'localhost' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(url.hostname);
    if (!(url.protocol === 'https:' || (url.protocol === 'http:' && loopback)) || url.username || url.password || url.search || url.hash) { ctx.addIssue({ code: 'custom', message: 'url' }); return z.NEVER; }
    return url.href.endsWith('/') ? url.href : `${url.href}/`;
  })]), '', 'leer, HTTPS-URLs oder http:// nur auf Loopback');
  const mirrorToken = env.IMAGE_MIRROR_TOKEN || null;
  const authSecret = env.BETTER_AUTH_SECRET
    ? read('BETTER_AUTH_SECRET', z.string().min(32), '', 'Zeichenketten mit mindestens 32 Zeichen')
    : null;
  return {
    dataDir: read('DATA_DIR', nonempty, '/data', 'nicht leere Verzeichnispfade'),
    port,
    hostname: read('HOSTNAME', nonempty, '0.0.0.0', 'nicht leere Hostnamen oder IP-Adressen'),
    baseUrl: read('BASE_URL', z.url({ protocol: /^https?$/ }), `http://localhost:${port}`, 'HTTP- oder HTTPS-URLs'),
    registrationOpen: boolean('REGISTRATION_OPEN', 'false'),
    resendApiKey,
    mailFrom,
    smtp,
    signupLimitPerHour: read('SIGNUP_LIMIT_PER_HOUR', z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(1)), '20', 'ganze Zahlen ab 1'),
    entryLimitPerHour: read('ENTRY_LIMIT_PER_HOUR', z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(1)), '600', 'ganze Zahlen ab 1'),
    productLimitPerHour: read('PRODUCT_LIMIT_PER_HOUR', z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(1)), '20', 'ganze Zahlen ab 1'),
    confirmLimitPerHour: read('CONFIRM_LIMIT_PER_HOUR', z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(1)), '30', 'ganze Zahlen ab 1'),
    photoLimitPerHour: read('PHOTO_LIMIT_PER_HOUR', z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(1)), '30', 'ganze Zahlen ab 1'),
    restoreMaxBytes: read('RESTORE_MAX_BYTES', z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(1).max(20 * 1024 * 1024)), '20971520', 'ganze Zahlen von 1 bis 20971520'),
    // Nicht fest `cf-connecting-ip`: ohne Cloudflare davor wäre der Header frei wählbar (Spec Nachtrag T8).
    trustedIpHeader: read('TRUSTED_IP_HEADER', z.string().trim().toLowerCase().regex(/^[a-z0-9-]*$/).transform(v => v || null), '', 'Namen eines HTTP-Headers oder leer'),
    priceMaxAgeDays: read('PRICE_MAX_AGE_DAYS', z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(0).max(365)), '7', 'ganze Zahlen von 0 bis 365'),
    authSecret,
    catalogUpdate: boolean('CATALOG_UPDATE', 'true'),
    catalogPackage: read('CATALOG_PACKAGE', z.enum(['on', 'off']).transform(v => v === 'on'), 'on', 'on oder off'),
    catalogPackageDir: read('CATALOG_PACKAGE_DIR', nonempty, resolve('catalog/package'), 'nicht leere Verzeichnispfade'),
    catalogPublicKeys: read('CATALOG_PUBLIC_KEYS', nonempty, resolve('catalog/keys'), 'nicht leere Verzeichnispfade'),
    catalogUrl,
    imageCacheMaxMb: read('IMAGE_CACHE_MAX_MB', z.union([z.literal('').transform(() => null), z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(1))]), '', 'leer (keine Grenze) oder ganze Zahlen ab 1'),
    imageMirror: mirrorUrl && mirrorToken ? { url: mirrorUrl, token: mirrorToken } : null,
    imageMinFreeMb: read('IMAGE_MIN_FREE_MB', z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(0)), '2048', 'ganze Zahlen ab 0'),
    timezone,
    workerDir: read('WORKER_DIR', nonempty, resolve('dist/worker'), 'nicht leere Verzeichnispfade'),
    migrationsDir: read('MIGRATIONS_DIR', nonempty, resolve('drizzle'), 'nicht leere Verzeichnispfade'),
    version,
  };
}

/** `host:port` für Meldungen und Anzeige, IPv6 in Klammern; nie Zugangsdaten. */
export const smtpServer = (smtp: SmtpConfig): string => `${smtp.host.includes(':') ? `[${smtp.host}]` : smtp.host}:${smtp.port}`;

/** Hat die Instanz einen Mailweg (Resend oder SMTP, jeweils mit Absender)? Für alles, was „Mail vorhanden“ prüft (Spec SMTP §2.2). */
export const mailConfigured = (config: Config): boolean => !!config.mailFrom && !!(config.resendApiKey || config.smtp);

/**
 * Nur die Form (Spec SMTP §2.1): Schema `smtp`/`smtps`, Host, Port, Benutzer und Passwort nur zusammen, kein Pfad, keine Query, kein Fragment.
 * TLS und Zertifikat zeigen sich erst beim Versand. Die Meldung nennt nie den Wert, also nie Zugangsdaten.
 */
function parseSmtpUrl(value: string, insecure: boolean): SmtpConfig {
  const fail = (): never => { throw new ConfigError('SMTP_URL', 'smtp://[benutzer:passwort@]host[:port] oder smtps://…, ohne Pfad und Query (Zugangsdaten URL-kodiert)'); };
  let url: URL;
  try { url = new URL(value); } catch { return fail(); }
  if (url.protocol !== 'smtp:' && url.protocol !== 'smtps:') return fail();
  if (!url.hostname || (url.pathname !== '' && url.pathname !== '/') || url.search || url.hash || !!url.username !== !!url.password) return fail();
  const secure = url.protocol === 'smtps:';
  if (secure && insecure) throw new ConfigError('SMTP_INSECURE', 'true nur mit smtp://, nie mit smtps://');
  const port = url.port ? Number(url.port) : secure ? 465 : 587;
  let user: string | null = null; let pass: string | null = null;
  try { if (url.username) { user = decodeURIComponent(url.username); pass = decodeURIComponent(url.password); } } catch { return fail(); }
  return { host: url.hostname.replace(/^\[(.*)\]$/, '$1'), port, secure, requireTLS: !secure && !insecure, user, pass };
}
