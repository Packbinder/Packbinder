import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, test, vi } from 'vitest';
import de from '../../../messages/de.json';
import en from '../../../messages/en.json';
import type { SetupStatus } from '@/core/setup/state';

vi.mock('next/navigation', async original => ({ ...await original<object>(), useRouter: () => ({ refresh() {} }), usePathname: () => '/de', useParams: () => ({}), useSearchParams: () => new URLSearchParams() }));
const { SetupProgress, setupProgressView } = await import('./setup-progress');
const { startSetupRefresh, SETUP_REFRESH_MS } = await import('./setup-refresh');
const html = (node: ReactNode, locale: 'de' | 'en' = 'de') => renderToStaticMarkup(<NextIntlClientProvider locale={locale} messages={locale === 'de' ? de : en} timeZone="UTC">{node}</NextIntlClientProvider>);
const text = (out: string) => out.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const status = (bootstrap: SetupStatus['bootstrap'], error: SetupStatus['error'] = null): SetupStatus => ({ completedAt: 'x', bootstrap, error, profileNotice: false });
afterEach(() => { vi.useRealTimers(); });

// Spec Erster Start §1: Ladehinweis für Admins, je Stand ein Text; nur offen mit Takt, bei Fehler mit Link, fertig oder ohne Lauf nichts.
test('the view follows the bootstrap: open without and with catalog, failed with step and code, done or none is empty', () => {
  expect(setupProgressView(status('pending'), false)).toEqual({ kind: 'catalog', refresh: true });
  expect(setupProgressView(status('running'), false)).toEqual({ kind: 'catalog', refresh: true });
  expect(setupProgressView(status('running'), true)).toEqual({ kind: 'prices', refresh: true });
  expect(setupProgressView(status('failed', { code: 'SETUP_PRICES_FAILED', step: 'prices', at: 'x' }), true))
    .toEqual({ kind: 'failed', step: 'prices', code: 'SETUP_PRICES_FAILED', refresh: false });
  expect(setupProgressView(status('failed'), false)).toEqual({ kind: 'failed', step: 'catalog', code: 'INTERNAL', refresh: false });
  expect(setupProgressView(status('done'), true)).toBeNull();
  expect(setupProgressView(status(null), false)).toBeNull();
});
test('texts in German and English; the failure is an alert with a link to the admin area', () => {
  const loading = html(<SetupProgress view={{ kind: 'catalog', refresh: true }} />);
  expect(loading).toContain('role="status"');
  expect(text(loading)).toBe('Der Katalog wird geladen. Das kann einige Minuten dauern; Karten und Produkte erscheinen danach von selbst.');
  expect(text(html(<SetupProgress view={{ kind: 'prices', refresh: true }} />))).toBe('Der Katalog ist da, die Preise werden noch geladen.');
  expect(text(html(<SetupProgress view={{ kind: 'prices', refresh: true }} />, 'en'))).toBe('The catalog is here, prices are still loading.');
  const failed = html(<SetupProgress view={{ kind: 'failed', step: 'prices', code: 'SETUP_PRICES_FAILED', refresh: false }} />);
  expect(failed).toContain('role="alert"');
  expect(text(failed)).toContain('Die Einrichtung hängt bei den Preisen (SETUP_PRICES_FAILED).');
  expect(failed).toMatch(/<a [^>]*href="\/de\/einstellungen\/verwaltung"[^>]*>Zur Verwaltung<\/a>/);
  expect(text(html(<SetupProgress view={{ kind: 'failed', step: 'catalog', code: 'PACKAGE_SIGNATURE', refresh: false }} />, 'en'))).toContain('Setup is stuck at the catalog (PACKAGE_SIGNATURE).');
  expect(failed).not.toContain('Erneut versuchen');
});
test('the refresh ticks every 15 seconds only while the tab is visible and stops on unmount', () => {
  vi.useFakeTimers();
  const refresh = vi.fn();
  const doc = { visibilityState: 'visible' as DocumentVisibilityState };
  expect(SETUP_REFRESH_MS).toBe(15_000);
  const stop = startSetupRefresh(refresh, doc);
  vi.advanceTimersByTime(14_999); expect(refresh).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1); expect(refresh).toHaveBeenCalledTimes(1);
  doc.visibilityState = 'hidden';
  vi.advanceTimersByTime(45_000); expect(refresh).toHaveBeenCalledTimes(1);
  doc.visibilityState = 'visible';
  vi.advanceTimersByTime(15_000); expect(refresh).toHaveBeenCalledTimes(2);
  stop();
  vi.advanceTimersByTime(60_000); expect(refresh).toHaveBeenCalledTimes(2);
});
