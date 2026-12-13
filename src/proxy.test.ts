import { NextRequest } from 'next/server';
import { afterEach, expect, test, vi } from 'vitest';
import proxy from './proxy';

// TCG-1: `headers()` in next.config.ts wird beim Build ausgewertet, BASE_URL gilt erst zur Laufzeit; HSTS setzt deshalb der Proxy.
afterEach(() => { vi.unstubAllEnvs(); });
const HSTS = 'strict-transport-security';
const hstsOf = (path: string) => proxy(new NextRequest(`http://127.0.0.1:3000${path}`)).headers.get(HSTS);

test('https BASE_URL sets HSTS on pages, without subdomains or preload', () => {
  vi.stubEnv('BASE_URL', 'https://packbinder.example.test');
  expect(hstsOf('/de/anmelden')).toBe('max-age=31536000');
});
test('https BASE_URL also sets it on redirects of the proxy', () => {
  vi.stubEnv('BASE_URL', 'https://packbinder.example.test');
  const response = proxy(new NextRequest('http://127.0.0.1:3000/anmelden'));
  expect(response.status).toBeGreaterThanOrEqual(300);
  expect(response.headers.get(HSTS)).toBe('max-age=31536000');
});
test('https BASE_URL also sets it on the redirect of a bad set address', () => {
  vi.stubEnv('BASE_URL', 'https://packbinder.example.test');
  const response = proxy(new NextRequest('http://127.0.0.1:3000/de/katalog/pokemon/set/abc-%25'));
  expect(response.status).toBe(308);
  expect(response.headers.get(HSTS)).toBe('max-age=31536000');
});
test.each([['http://localhost:3000'], [undefined]])('BASE_URL %s gets no HSTS', value => {
  vi.stubEnv('BASE_URL', value as string);
  expect(hstsOf('/de/anmelden')).toBeNull();
});

test.each(['/de/bestand/x%25', '/en/catalog/x%25/cards', '/de/bestand/%E0%A4%A'])('bad dynamic path %s returns 404 before rewriting', path => {
  expect(proxy(new NextRequest(`http://127.0.0.1:3000${path}`)).status).toBe(404);
});
