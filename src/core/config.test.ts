import { randomBytes } from 'node:crypto';
import { expect, test } from 'vitest';
import { ConfigError, loadConfig, mailConfigured } from './config';
import { version } from '../../package.json';

test('defaults', () => {
  expect(loadConfig({})).toMatchObject({ dataDir: '/data', port: 3000, hostname: '0.0.0.0', baseUrl: 'http://localhost:3000', registrationOpen: false, resendApiKey: null, catalogUpdate: true, timezone: 'Europe/Berlin', version });
});
test('reads values', () => {
  expect(loadConfig({ DATA_DIR: '/tmp/x', PORT: '8080', HOSTNAME: 'localhost', BASE_URL: 'https://example.org', RESEND_API_KEY: 'test-key', MAIL_FROM: 'noreply@example.org', REGISTRATION_OPEN: 'true', CATALOG_UPDATE: 'false', TZ: 'UTC', MIGRATIONS_DIR: '/migrations' }))
    .toMatchObject({ dataDir: '/tmp/x', port: 8080, hostname: 'localhost', baseUrl: 'https://example.org', resendApiKey: 'test-key', registrationOpen: true, catalogUpdate: false, timezone: 'UTC', migrationsDir: '/migrations' });
});
test.each(['abc', '0', '65536', '3.5', ''])('rejects invalid port %s', (port) => {
  expect(() => loadConfig({ PORT: port })).toThrow(/PORT/);
});
test.each(['REGISTRATION_OPEN', 'CATALOG_UPDATE'])('rejects invalid boolean with allowed values for %s', (variable) => {
  expect(() => loadConfig({ [variable]: 'vielleicht' })).toThrow(new ConfigError(variable, 'true oder false'));
});
test('rejects unknown timezone', () => { expect(() => loadConfig({ TZ: 'Mars/Olympus' })).toThrow(/TZ/); });
test('rejects invalid base URL without including its value', () => {
  expect(() => loadConfig({ BASE_URL: 'invalid-secret' })).toThrow(/BASE_URL/);
  expect(() => loadConfig({ BASE_URL: 'invalid-secret' })).not.toThrow(/invalid-secret/);
});
test('mail, sign-up limit and auth secret defaults', () => {
  expect(loadConfig({})).toMatchObject({ mailFrom: null, signupLimitPerHour: 20, authSecret: null });
});
test('RESEND_API_KEY without MAIL_FROM is rejected', () => { expect(() => loadConfig({ RESEND_API_KEY: 're_x' })).toThrow(/MAIL_FROM/); });
test('RESEND_API_KEY with MAIL_FROM is accepted', () => {
  expect(loadConfig({ RESEND_API_KEY: 're_x', MAIL_FROM: 'Packbinder <noreply@example.org>' }).mailFrom).toBe('Packbinder <noreply@example.org>');
});
// Spec SMTP §2.1, Abnahme 1: genau ein Mailweg, nur geprüfte Felder, nie Zugangsdaten in einer Meldung.
const FROM = 'Packbinder <noreply@example.org>';
test('without SMTP_URL there is no SMTP; mailConfigured needs a way and a sender', () => {
  expect(loadConfig({}).smtp).toBeNull();
  expect(loadConfig({ SMTP_INSECURE: 'true' }).smtp).toBeNull();
  expect(mailConfigured(loadConfig({}))).toBe(false);
  expect(mailConfigured(loadConfig({ RESEND_API_KEY: 're_x', MAIL_FROM: FROM }))).toBe(true);
  expect(mailConfigured(loadConfig({ SMTP_URL: 'smtp://mail.example.org', MAIL_FROM: FROM }))).toBe(true);
});
test('smtp:// requires STARTTLS, smtps:// starts with TLS; credentials are decoded, ports have defaults', () => {
  expect(loadConfig({ SMTP_URL: 'smtp://user%40example.org:p%3Ass%2Fw@mail.example.org:2587', MAIL_FROM: FROM }).smtp)
    .toEqual({ host: 'mail.example.org', port: 2587, secure: false, requireTLS: true, user: 'user@example.org', pass: 'p:ss/w' });
  expect(loadConfig({ SMTP_URL: 'smtp://mail.example.org', MAIL_FROM: FROM }).smtp).toEqual({ host: 'mail.example.org', port: 587, secure: false, requireTLS: true, user: null, pass: null });
  expect(loadConfig({ SMTP_URL: 'smtps://u:p@mail.example.org/', MAIL_FROM: FROM }).smtp).toEqual({ host: 'mail.example.org', port: 465, secure: true, requireTLS: false, user: 'u', pass: 'p' });
  expect(loadConfig({ SMTP_URL: 'smtp://[::1]:25', MAIL_FROM: FROM, SMTP_INSECURE: 'true' }).smtp).toEqual({ host: '::1', port: 25, secure: false, requireTLS: false, user: null, pass: null });
  expect(loadConfig({ SMTP_URL: 'smtp://localhost:25', MAIL_FROM: FROM, SMTP_INSECURE: 'false' }).smtp).toMatchObject({ requireTLS: true });
});
test('SMTP_URL without MAIL_FROM, together with RESEND_API_KEY, or SMTP_INSECURE with smtps:// is a configuration error', () => {
  expect(() => loadConfig({ SMTP_URL: 'smtp://mail.example.org' })).toThrow(/MAIL_FROM/);
  expect(() => loadConfig({ SMTP_URL: 'smtp://mail.example.org', RESEND_API_KEY: 're_x', MAIL_FROM: FROM })).toThrow(/SMTP_URL.*RESEND_API_KEY/);
  expect(() => loadConfig({ SMTP_URL: 'smtps://mail.example.org', MAIL_FROM: FROM, SMTP_INSECURE: 'true' })).toThrow(/SMTP_INSECURE/);
  expect(() => loadConfig({ SMTP_URL: 'smtp://mail.example.org', MAIL_FROM: FROM, SMTP_INSECURE: 'ja' })).toThrow(new ConfigError('SMTP_INSECURE', 'true oder false'));
});
// Je Lauf erzeugt, damit kein Passwort-Literal im Repo steht (gitleaks).
const SECRET_USER = `nutzer${randomBytes(6).toString('hex')}`; const SECRET_PASS = randomBytes(12).toString('hex');
test.each([
  `http://${SECRET_USER}:${SECRET_PASS}@mail.example.org`,
  `smtp://${SECRET_USER}:${SECRET_PASS}@mail.example.org:587?tls=off`,
  `smtp://${SECRET_USER}:${SECRET_PASS}@mail.example.org:587/pfad`,
  `smtp://${SECRET_USER}:${SECRET_PASS}@mail.example.org:587#x`,
  `smtp://${SECRET_USER}:${SECRET_PASS}@mail.example.org:99999`,
  `smtp://${SECRET_USER}@mail.example.org`,
  `smtp://:${SECRET_PASS}@mail.example.org`,
  `smtp://${SECRET_USER}:%E0%A4-${SECRET_PASS}@mail.example.org`,
  `smtp://${SECRET_USER}:${SECRET_PASS}@`,
  `${SECRET_USER}:${SECRET_PASS}`,
])('rejects SMTP_URL %s without naming user or password', url => {
  const error = (() => { try { loadConfig({ SMTP_URL: url, MAIL_FROM: FROM }); } catch (e) { return e as Error; } })();
  expect(error).toBeInstanceOf(ConfigError);
  expect((error as ConfigError).variable).toBe('SMTP_URL');
  expect(error!.message).not.toContain(SECRET_USER);
  expect(error!.message).not.toContain(SECRET_PASS);
});
test('SIGNUP_LIMIT_PER_HOUR defaults to 20 and rejects 0', () => {
  expect(loadConfig({}).signupLimitPerHour).toBe(20);
  expect(loadConfig({ SIGNUP_LIMIT_PER_HOUR: '5' }).signupLimitPerHour).toBe(5);
  expect(() => loadConfig({ SIGNUP_LIMIT_PER_HOUR: '0' })).toThrow(/SIGNUP_LIMIT_PER_HOUR/);
  expect(() => loadConfig({ SIGNUP_LIMIT_PER_HOUR: '2.5' })).toThrow(/SIGNUP_LIMIT_PER_HOUR/);
});
test('short BETTER_AUTH_SECRET is rejected without including its value', () => {
  expect(() => loadConfig({ BETTER_AUTH_SECRET: 'kurz' })).toThrow(/BETTER_AUTH_SECRET/);
  expect(() => loadConfig({ BETTER_AUTH_SECRET: 'kurz' })).not.toThrow(/kurz/);
  expect(loadConfig({ BETTER_AUTH_SECRET: 'x'.repeat(32) }).authSecret).toBe('x'.repeat(32));
});
test('CATALOG_URL defaults to the public catalog and off disables only the download', () => {
  expect(loadConfig({}).catalogUrl).toBe('https://data.packbinder.com/catalog/v1/');
  expect(loadConfig({ CATALOG_URL: 'off' })).toMatchObject({ catalogUrl: null, catalogPackage: true });
  expect(loadConfig({ CATALOG_URL: 'https://mirror.example.org/packbinder' }).catalogUrl).toBe('https://mirror.example.org/packbinder/');
});
test.each(['http://127.0.0.1:8080/catalog/v1/', 'http://localhost:9/v1/', 'http://[::1]:9/v1/', 'http://127.1.2.3/'])('CATALOG_URL accepts http only on loopback: %s', url => {
  expect(loadConfig({ CATALOG_URL: url }).catalogUrl).toBe(url);
});
test.each(['http://example.org/catalog/v1/', 'http://10.0.0.1/', 'ftp://example.org/', 'file:///etc/', 'nicht-geheim-aber-ungültig', '', 'https://user:pw@example.org/', 'https://example.org/?x=1'])('CATALOG_URL rejects %s with its variable name only', url => {
  expect(() => loadConfig({ CATALOG_URL: url })).toThrow(/^CATALOG_URL: /);
  if (url) expect(() => loadConfig({ CATALOG_URL: url })).not.toThrow(url);
});

test('TRUSTED_IP_HEADER is empty by default, lower-cases a header name and refuses anything else', () => {
  expect(loadConfig({}).trustedIpHeader).toBeNull();
  expect(loadConfig({ TRUSTED_IP_HEADER: '' }).trustedIpHeader).toBeNull();
  expect(loadConfig({ TRUSTED_IP_HEADER: 'CF-Connecting-IP' }).trustedIpHeader).toBe('cf-connecting-ip');
  for (const value of ['a b', 'x,y', 'x:y']) expect(() => loadConfig({ TRUSTED_IP_HEADER: value })).toThrow(/TRUSTED_IP_HEADER/);
});
