import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { SearchSelect, searchOptions } from './search-select';

// Set-Suche (Spec TCG-27 §2a). Das Bedienen im Browser (Tippen, Pfeile, Enter, Esc, Tab) prüft e2e/catalog.spec.ts.
const pinned = [{ value: '', label: 'Alle Sets' }, { value: 'none', label: 'Ohne Set' }];
const options = [{ value: 'a', label: 'Scharlachrot & Purpur', keywords: 'SVI' }, { value: 'b', label: 'Évolutions céleste', keywords: 'EVS' }, { value: 'c', label: 'Paldea', keywords: 'PAL' }];

test('search narrows by name or code anywhere, without case and accents; pinned entries always stay on top', () => {
  expect(searchOptions(pinned, options, '').map(o => o.value)).toEqual(['', 'none', 'a', 'b', 'c']);
  expect(searchOptions(pinned, options, 'purpur').map(o => o.value)).toEqual(['', 'none', 'a']);
  expect(searchOptions(pinned, options, 'evolutions celeste').map(o => o.value)).toEqual(['', 'none', 'b']);
  expect(searchOptions(pinned, options, ' pal ').map(o => o.value)).toEqual(['', 'none', 'c']);
  expect(searchOptions(pinned, options, 'svi').map(o => o.value)).toEqual(['', 'none', 'a']);
  expect(searchOptions(pinned, options, 'nichts').map(o => o.value)).toEqual(['', 'none']);
});

test('before hydration the server renders a native select with the same name, options and choice', () => {
  const html = renderToStaticMarkup(<SearchSelect id="set" labelId="set-label" name="set" pinned={pinned} options={options} defaultValue="b" texts={{ search: 'Set suchen', empty: 'Kein Set gefunden', count: 'Treffer: {count}' }} />);
  expect(html).toContain('<select'); expect(html).toContain('name="set"'); expect(html).toContain('id="set"');
  expect(html).toContain('<option value="b" selected="">Évolutions céleste</option>');
  expect(html.indexOf('Alle Sets')).toBeLessThan(html.indexOf('Ohne Set')); expect(html.indexOf('Ohne Set')).toBeLessThan(html.indexOf('Scharlachrot'));
});
