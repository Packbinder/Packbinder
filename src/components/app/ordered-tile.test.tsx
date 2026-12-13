import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import de from '../../../messages/de.json';
import en from '../../../messages/en.json';
vi.mock('@/i18n/navigation', () => ({ Link: ({ children }: { children: ReactNode }) => <a>{children}</a> }));
import { OrderedTile } from './ordered-tile';

// Spec Bestellt §2: Kachel „Bestellt“: Stück und Summe der Kaufpreise je Währung, im Privatmodus verdeckt; Sprung in die Ansicht.
const html = (summary: Parameters<typeof OrderedTile>[0]['summary'], locale: 'de' | 'en' = 'de') => renderToStaticMarkup(
  <NextIntlClientProvider locale={locale} messages={locale === 'de' ? de : en} timeZone="UTC"><OrderedTile summary={summary} cardsHref="/collection/cards" sealedHref="/collection/sealed" /></NextIntlClientProvider>);

test('shows pieces and one sum per currency, never added up, and marks the sums as sensitive', () => {
  const tile = html({ pieces: 6, withoutPrice: 2, byCurrency: { EUR: 2100, USD: 300 } });
  expect(tile).toContain('6 Stück unterwegs');
  expect(tile).toMatch(/21,00.€/);
  expect(tile).toMatch(/3,00.\$/);
  expect(tile).toContain('2 Stück ohne Kaufpreis');
  expect(tile.match(/data-sensitive=""/g)).toHaveLength(2);
  expect(html({ pieces: 1, withoutPrice: 0, byCurrency: { EUR: 100 } }, 'en')).toContain('1 piece on the way');
});

test('without a missing price there is no such line', () => {
  expect(html({ pieces: 1, withoutPrice: 0, byCurrency: { EUR: 100 } })).not.toContain('ohne Kaufpreis');
});
