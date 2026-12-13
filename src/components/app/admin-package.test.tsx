import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import de from '../../../messages/de.json';
import en from '../../../messages/en.json';
import { CatalogPackageStatus } from './admin-package';

const html = (node: ReactNode, locale: 'de' | 'en' = 'de') =>
  renderToStaticMarkup(<NextIntlClientProvider locale={locale} messages={locale === 'de' ? de : en} timeZone="UTC">{node}</NextIntlClientProvider>);
const text = (out: string) => out.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const failed = { at: '2026-10-31T04:23:00.000Z', status: 'error' as const, error: { code: 'NETWORK', message: 'fetch failed' } };

test('package version with its origin and the last download error, in German and English', () => {
  const plainDe = text(html(<CatalogPackageStatus packageOn downloadOn current={{ version: '20261021.1', origin: 'download' }} download={failed} />));
  expect(plainDe).toContain('Version 20261021.1, heruntergeladen');
  expect(plainDe).toContain('Letzter Download fehlgeschlagen');
  expect(plainDe).toContain('NETWORK'); expect(plainDe).toContain('Das vorhandene Paket gilt weiter.');
  expect(plainDe).not.toContain('fetch failed');
  const plainEn = text(html(<CatalogPackageStatus packageOn downloadOn current={{ version: '20261020.1', origin: 'image' }} download={failed} />, 'en'));
  expect(plainEn).toContain('Version 20261020.1, shipped with the image');
  expect(plainEn).toContain('Last download failed');
});
test('no error after a successful download; switched off states are named', () => {
  expect(text(html(<CatalogPackageStatus packageOn downloadOn current={{ version: '20261021.1', origin: 'download' }} download={{ at: failed.at, status: 'downloaded', version: '20261021.1' }} />))).not.toContain('fehlgeschlagen');
  expect(text(html(<CatalogPackageStatus packageOn downloadOn={false} current={null} download={null} />))).toContain('Kein gültiges Katalog-Paket vorhanden. Der Download ist ausgeschaltet (CATALOG_URL=off).');
  const off = text(html(<CatalogPackageStatus packageOn={false} downloadOn current={null} download={failed} />));
  expect(off).toContain('Das Katalog-Paket ist ausgeschaltet (CATALOG_PACKAGE=off).'); expect(off).not.toContain('NETWORK');
});
