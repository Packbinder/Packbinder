import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import de from '../../../messages/de.json';
import { CatalogCards, CatalogProducts } from './catalog-list';
import { CardList, SealedList, type CardRow } from './entry-list';
import { ImageFooter, ItemImage } from './item-image';

const html = (node: ReactNode) => renderToStaticMarkup(<NextIntlClientProvider locale="de" messages={de} timeZone="UTC">{node}</NextIntlClientProvider>);

// Spec Bilder B3: Listen laden träge, Alt-Text ist Name mit Set und Nummer; ohne Adresse bleibt der Platzhalter.
test('item image is lazy in lists, eager in detail; without an address the placeholder carries no alt text', () => {
  expect(html(<ItemImage src="/api/images/catalog/i1/small" alt="Karte, Set 1" kind="card" />)).toMatch(/<img[^>]*src="\/api\/images\/catalog\/i1\/small"[^>]*alt="Karte, Set 1"[^>]*loading="lazy"|<img[^>]*loading="lazy"[^>]*alt="Karte, Set 1"/);
  expect(html(<ItemImage src="/x/large" alt="Karte" kind="card" size="large" />)).toContain('loading="eager"');
  const placeholder = html(<ItemImage src={null} alt="Karte" kind="sealed" category="display" />);
  expect(placeholder).not.toContain('<img'); expect(placeholder).toContain('aria-hidden="true"');
  expect(placeholder).not.toContain('<svg');
});

test('catalog and collection lists show the small image with alt text and a button for the large one', () => {
  const card = { wished: false, id: 'c1', number: '4', name: 'Karte', rarity: null, variants: [], owned: 0, prices: [], addHref: '/add' as const, image: '/api/images/catalog/c1/small', imageLarge: '/api/images/catalog/c1/large', alt: 'Karte, Set 4' };
  const out = html(<CatalogCards rows={[card, { ...card, id: 'c2', image: null, imageLarge: null }]} q="" caption="x" />);
  expect(out).toContain('src="/api/images/catalog/c1/small"');
  expect(out).toContain('aria-label="Bild von Karte, Set 4 vergrößern"');
  expect(out.match(/<img/g)).toHaveLength(2); // je eine Kachel und eine Tabellenzeile; Karte 2 nur Platzhalter
  const product = { wished: false, id: 'p1', name: 'Display', category: 'Display', categoryId: 'display', set: '', language: 'EN', date: null, owned: 0, prices: [], addHref: '/add/sealed' as const, image: null };
  expect(html(<CatalogProducts rows={[product]} q="" caption="x" />)).not.toContain('<img');
  const row: CardRow = { id: 'r1', game: 'Demo', set: 'Set', setCode: 'S', number: '1', name: 'Karte', variant: 'Normal', language: 'DE', condition: 'NM',
    quantity: 1, values: [{ currency: 'EUR', basis: 'none', valueMinor: null, differenceMinor: null }], costMinor: null, purchaseCurrency: 'EUR', offersHref: null,
    image: '/api/images/catalog/i1/small?lang=de', imageLarge: '/api/images/catalog/i1/large?lang=de', alt: 'Karte, Set 1' };
  expect(html(<CardList rows={[row]} caption="x" />)).toContain('src="/api/images/catalog/i1/small?lang=de"');
  expect(html(<SealedList rows={[{ ...row, category: 'Display', categoryId: 'display', condition: 'sealed', image: null }]} caption="x" />)).not.toContain('<img');
});

test('image footer names the sources only when images are shown', () => {
  expect(html(<ImageFooter notes={[]} />)).toBe('');
  expect(html(<ImageFooter notes={['Bilder: TCGdex', 'Bilder: Scryfall']} />)).toContain('Bilder: TCGdex · Bilder: Scryfall');
});

test('source documentation URLs in footer notes are clickable HTTPS links', () => {
  const out = html(<ImageFooter notes={['API: https://example.test/api']} />);
  expect(out).toContain('href="https://example.test/api"');
  expect(html(<ImageFooter notes={['javascript:alert(1)']} />)).not.toContain('<a');
});


test('all list images use a density-independent 56 px box with 5:7 aspect ratio', async () => {
  const { readFileSync } = await import('node:fs');
  for (const size of ['small', 'medium'] as const) expect(html(<ItemImage src="/image" alt="Karte" kind="card" size={size} />)).toContain('item-image-list');
  const css = readFileSync('src/app/globals.css', 'utf8');
  expect(css).toMatch(/@utility item-image-list\s*\{[^}]*width: 3.5rem;[^}]*aspect-ratio: 5 \/ 7;/);
});
