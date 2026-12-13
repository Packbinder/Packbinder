import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import de from '../../../messages/de.json';
import { CATALOG_NO_SET, catalogFields } from '@/app/_lib/catalog-view';
import { CatalogCards, CatalogFilter, CatalogListLoading, CatalogProducts, MinValueNote, SetFacts } from './catalog-list';

const html = (node: ReactNode) => renderToStaticMarkup(<NextIntlClientProvider locale="de" messages={de} timeZone="UTC">{node}</NextIntlClientProvider>);
const text = (node: ReactNode) => html(node)
  .replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

// Befund Gegenleser PR #75 (low): Karten ohne Varianten haben kein Master-Set, ihre fehlenden Karten aber einen Kostenhinweis.
test('set row facts: the cost hint shows without variants; master progress only with variants; nothing for hobby or a complete set', () => {
  const unpriced = { EUR: { minor: null, priced: 0, unpriced: 2 } };
  expect(text(<SetFacts master={{ owned: 0, total: 0 }} costs={unpriced} />)).toBe('Kosten bis vollständig: kein Preis für die 2 fehlenden');
  expect(text(<SetFacts master={{ owned: 1, total: 4 }} costs={{ EUR: { minor: 250, priced: 1, unpriced: 0 } }} />)).toMatch(/^Master-Set: 1 von 4 Varianten ab 2,50\s€ bis vollständig$/);
  expect(text(<SetFacts master={{ owned: 1, total: 4 }} costs={null} />)).toBe('Master-Set: 1 von 4 Varianten');
  expect(text(<SetFacts master={{ owned: 0, total: 0 }} costs={{ EUR: { minor: null, priced: 0, unpriced: 0 } }} />)).toBe('');
});

// Katalog-Filter (Spec Katalog-Filter §2): die Felder erscheinen nur mit Werten, die Auswahl folgt dem Zustand.
const filter = { action: '/de/katalog/demo-game/karten', fields: catalogFields('de') };
const cards = { filter: 'all', sort: 'set', dir: 'asc', q: '' };
const sealed = { filter: 'all', sort: 'date', dir: 'desc', q: '' };
const SIX = 'sm:grid-cols-3';

test('rarity field: all rarities first, the shown value selected, gone without values; the text of the source stays as it is', () => {
  const out = html(<CatalogFilter {...filter} kind="cards" state={{ ...cards, rarity: 'Rare Holo & Co. 100%' }} sets={[]} rarities={['Common', 'Rare Holo & Co. 100%']} />);
  expect(out).toContain('name="seltenheit"');
  expect(out).toContain('<option value="">Alle Seltenheiten</option>');
  expect(out).toContain('<option value="Rare Holo &amp; Co. 100%" selected="">Rare Holo &amp; Co. 100%</option>');
  expect(html(<CatalogFilter {...filter} kind="cards" state={cards} sets={[]} rarities={[]} />)).not.toContain('name="seltenheit"');
});

test('product filter: category and set with „no set“ first; no set field for a game without sets', () => {
  const categories = [{ value: 'tin', label: 'Tin' }];
  const sets = [{ value: CATALOG_NO_SET, label: 'Ohne Set' }, { value: 'abc', label: 'Probeset (sample)' }];
  const both = html(<CatalogFilter {...filter} kind="sealed" state={{ ...sealed, set: 'none', category: 'tin' }} sets={sets} categories={categories} />);
  expect(both).toContain('name="art"'); expect(both).toContain('<option value="">Alle Produktarten</option>'); expect(both).toContain('<option value="tin" selected="">Tin</option>');
  expect(both.indexOf('Alle Sets')).toBeLessThan(both.indexOf('Ohne Set')); expect(both).toContain('<option value="none" selected="">Ohne Set</option>');
  const none = html(<CatalogFilter {...filter} kind="sealed" state={sealed} categories={categories} />);
  expect(none).toContain('name="art"'); expect(none).not.toContain('name="set"');
  expect(html(<CatalogFilter {...filter} kind="sealed" state={sealed} categories={[]} />)).not.toContain('name="art"');
});

test('the grid only changes with six fields', () => {
  const categories = [{ value: 'tin', label: 'Tin' }];
  expect(html(<CatalogFilter {...filter} kind="sealed" state={sealed} sets={[{ value: 'abc', label: 'Set' }]} categories={categories} />)).toContain(SIX);
  expect(html(<CatalogFilter {...filter} kind="cards" state={cards} sets={[{ value: 'abc', label: 'Set' }]} rarities={['Rare']} />)).toContain(SIX);
  expect(html(<CatalogFilter {...filter} kind="cards" state={cards} sets={[{ value: 'abc', label: 'Set' }]} />)).not.toContain(SIX);
  expect(html(<CatalogFilter {...filter} kind="sealed" state={sealed} categories={categories} />)).not.toContain(SIX);
  expect(html(<CatalogFilter {...filter} kind="card" state={{ filter: 'all', sort: 'number', dir: 'asc', q: '' }} />)).not.toContain(SIX);
});

// Katalog-Sortierung (Spec TCG-27 §2): ein Feld, je Schlüssel beide Richtungen; gewählt ist das Paar aus dem Zustand.
test('sort field: every key in both directions with the direction in the text; the shown pair is selected', () => {
  const out = html(<CatalogFilter {...filter} kind="card" state={{ filter: 'all', sort: 'value', dir: 'asc', q: '' }} />);
  for (const option of ['<option value="nummer">Nummer aufsteigend</option>', '<option value="nummer-ab">Nummer absteigend</option>', '<option value="name">Name A–Z</option>',
    '<option value="name-ab">Name Z–A</option>', '<option value="wert">Wert: höchster zuerst</option>', '<option value="wert-auf" selected="">Wert: niedrigster zuerst</option>']) expect(out).toContain(option);
  const products = html(<CatalogFilter {...filter} kind="sealed" state={sealed} />);
  expect(products).toContain('<option value="datum" selected="">Neueste zuerst</option>'); expect(products).toContain('<option value="datum-auf">Älteste zuerst</option>');
  expect(html(<CatalogFilter {...filter} kind="cards" state={{ ...cards, dir: 'desc' }} />)).toContain('<option value="set-ab" selected="">Set und Nummer umgekehrt</option>');
});

test('column heads: links with a speaking name, aria-sort only on the active one; without links plain text', () => {
  const row = { wished: false, id: 'c1', number: '1', name: 'Probe', rarity: null, variants: [], owned: 0, prices: [], addHref: '/add' as const };
  const link = (sort: 'number' | 'name' | 'value' | 'date', dir: 'asc' | 'desc', active: 'asc' | 'desc' | null) => ({ href: { pathname: '/catalog/[game]/cards' as const, params: { game: 'x' }, query: { sort: `${sort}-${dir}` } }, sort, dir, active });
  const out = html(<CatalogCards rows={[row]} q="" caption="Karten" sortHeads={{ number: link('number', 'asc', null), name: link('name', 'asc', null), price: link('value', 'asc', 'desc') }} />);
  expect(out).toContain('aria-sort="descending"'); expect(out.match(/aria-sort=/g)).toHaveLength(1);
  expect(out).toContain('aria-label="Stückpreis, sortieren: Wert: niedrigster zuerst"'); expect(out).toContain('aria-label="Nr., sortieren: Nummer aufsteigend"');
  expect(out).toContain('sort=value-asc');
  expect(html(<CatalogCards rows={[row]} q="" caption="Karten" />)).not.toContain('aria-sort');
  const product = { wished: false, id: 'p1', name: 'Box', category: '', set: '', language: '', date: null, owned: 0, prices: [], addHref: '/add' as const };
  const products = html(<CatalogProducts rows={[product]} q="" caption="Produkte" sortHeads={{ name: link('name', 'asc', null), date: link('date', 'asc', 'desc'), price: link('value', 'desc', null) }} />);
  expect(products).toContain('aria-label="Erschienen, sortieren: Älteste zuerst"'); expect(products).toContain('aria-sort="descending"');
});

test('loading placeholder: busy, with its own text', () => {
  const out = html(<CatalogListLoading />);
  expect(out).toContain('aria-busy="true"'); expect(out).toContain('Liste wird geladen…'); expect(out).toContain('role="status"');
});

// Mindestwert (Spec TCG-27 §2b): nur mit Währung (Konto sieht fremde Preise), Stufen mit Betrag im Text; Hinweis mit Entfernen-Verweis.
test('minimum value field: only when offered, steps with the amount in the account currency, the shown step selected; note with a remove link', () => {
  expect(html(<CatalogFilter {...filter} kind="cards" state={cards} />)).not.toContain('name="mindestwert"');
  const out = html(<CatalogFilter {...filter} kind="cards" state={{ ...cards, minValue: 10 }} minValueCurrency="EUR" />);
  expect(out).toContain('name="mindestwert"'); expect(out).toContain('<option value="">Alle</option>');
  expect(out).toMatch(/<option value="10" selected="">ab 10\s€<\/option>/); expect(out).toMatch(/<option value="100">ab 100\s€<\/option>/);
  expect(html(<CatalogFilter {...filter} kind="sealed" state={sealed} minValueCurrency="USD" />)).toMatch(/ab 5\s\$/);
  const note = text(<MinValueNote kind="cards" value={10} currency="EUR" removeHref={{ pathname: '/catalog/[game]/cards', params: { game: 'x' } }} />);
  expect(note).toMatch(/^Nur Karten ab 10\s€ Filter entfernen$/);
  expect(html(<MinValueNote kind="products" value={50} currency="EUR" removeHref={{ pathname: '/catalog/[game]/sealed', params: { game: 'x' } }} />)).toContain('href="/de/katalog/x/produkte"');
});
