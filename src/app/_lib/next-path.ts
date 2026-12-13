import { routing } from '@/i18n/routing';

/** Rücksprung nach der Anmeldung: nur ein lokaler Pfad unter einer Sprache, sonst null (kein offener Redirect). */
export function safeNext(value: unknown): string | null {
  if (typeof value !== 'string' || !value.startsWith('/') || value.length > 2000) return null;
  if (/[\\\s]|%2f|%5c|\/\.\.?(\/|$)/i.test(value) || value.startsWith('//')) return null;
  const url = new URL(value, 'http://packbinder.invalid');
  if (url.origin !== 'http://packbinder.invalid') return null;
  const first = url.pathname.split('/')[1];
  if (url.pathname !== '/' && !(routing.locales as readonly string[]).includes(first)) return null;
  return url.pathname + url.search;
}
