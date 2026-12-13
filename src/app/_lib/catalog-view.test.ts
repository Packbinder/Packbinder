import { expect, test } from 'vitest';
import { CATALOG_NO_SET, catalogFields, catalogQuery, catalogSearch, catalogSortTarget, catalogSortValue, highlight, type CatalogListKind } from './catalog-view';

test('German and English parameters mean the same; nonsense falls back to the defaults', () => {
  const de = catalogQuery({ seite: '2', filter: 'fehlend', sort: 'name', q: ' Pika ' }, 'de', 'card');
  expect(de).toEqual({ page: 2, filter: 'missing', sort: 'name', dir: 'asc', q: 'Pika', master: false });
  expect(catalogQuery({ page: '2', filter: 'missing', sort: 'name', q: ' Pika ' }, 'en', 'card')).toEqual(de);
  expect(catalogQuery({ seite: '-3', filter: 'missing', sort: 'datum', q: ['a', 'b'] }, 'de', 'card')).toEqual({ page: 1, filter: 'all', sort: 'number', dir: 'asc', q: 'a', master: false });
  expect(catalogQuery({ sort: 'datum', filter: 'im-bestand' }, 'de', 'sealed')).toEqual({ page: 1, filter: 'owned', sort: 'date', dir: 'desc', q: '', master: false });
  expect(catalogQuery({ sort: 'number' }, 'en', 'sealed').sort).toBe('date');
  expect(catalogQuery({ q: 'x'.repeat(300) }, 'en', 'card').q).toHaveLength(100);
  // Master-Set: `master=1` in beiden Sprachen, nur bei Karten; alles andere ist aus.
  expect(catalogQuery({ master: '1', filter: 'fehlend' }, 'de', 'card')).toMatchObject({ master: true, filter: 'missing' });
  expect(catalogQuery({ master: 'yes' }, 'en', 'card').master).toBe(false);
  expect(catalogQuery({ master: '1' }, 'en', 'sealed').master).toBe(false);
});

test('search parameters in the URL use the language of the page and leave out defaults', () => {
  expect(catalogSearch('de', 'card', { page: 3, filter: 'missing', sort: 'number', dir: 'asc', q: 'Pika', master: false })).toEqual({ seite: '3', filter: 'fehlend', q: 'Pika' });
  expect(catalogSearch('en', 'sealed', { page: 1, filter: 'owned', sort: 'name', dir: 'asc', q: '', master: false })).toEqual({ filter: 'owned', sort: 'name' });
  expect(catalogSearch('de', 'card', { page: 1, filter: 'missing', sort: 'number', dir: 'asc', q: '', master: true })).toEqual({ filter: 'fehlend', master: '1' });
});

// Katalog-Filter (Spec Katalog-Filter §2): Seltenheit nur bei allen Karten, Art nur bei Produkten, Set bei beiden, nie auf der Set-Seite.
test('filter parameters are read per list kind, in both languages alike', () => {
  const de = { seltenheit: 'Rare', art: 'tin', set: 'abc' }; const en = { rarity: 'Rare', type: 'tin', set: 'abc' };
  expect(catalogQuery(de, 'de', 'cards')).toEqual({ page: 1, filter: 'all', sort: 'set', dir: 'asc', q: '', master: false, rarity: 'Rare', set: 'abc' });
  expect(catalogQuery(en, 'en', 'cards')).toEqual(catalogQuery(de, 'de', 'cards'));
  expect(catalogQuery(de, 'de', 'sealed')).toEqual({ page: 1, filter: 'all', sort: 'date', dir: 'desc', q: '', master: false, category: 'tin', set: 'abc' });
  expect(catalogQuery(en, 'en', 'sealed')).toEqual(catalogQuery(de, 'de', 'sealed'));
  expect(catalogQuery(de, 'de', 'card')).toEqual({ page: 1, filter: 'all', sort: 'number', dir: 'asc', q: '', master: false });
  expect(catalogQuery({ set: CATALOG_NO_SET }, 'en', 'sealed').set).toBe('none');
});

test('filter parameters go back into the address, special characters stay in the value', () => {
  const base = { page: 1, filter: 'all', q: '', master: false } as const;
  const rarity = 'Rare Holo & Co. 100%';
  expect(catalogSearch('de', 'cards', { ...base, sort: 'set', dir: 'asc', rarity, set: 'abc' })).toEqual({ seltenheit: rarity, set: 'abc' });
  expect(catalogSearch('en', 'cards', { ...base, sort: 'set', dir: 'asc', rarity })).toEqual({ rarity });
  expect(catalogSearch('de', 'sealed', { ...base, sort: 'date', dir: 'desc', category: 'tin', set: CATALOG_NO_SET })).toEqual({ art: 'tin', set: 'none' });
  expect(catalogSearch('en', 'sealed', { ...base, sort: 'date', dir: 'desc', category: 'tin' })).toEqual({ type: 'tin' });
  expect(catalogSearch('de', 'card', { ...base, sort: 'number', dir: 'asc', rarity, category: 'tin', set: 'abc' })).toEqual({});
});

test('rarity and category are never shortened, only the set is cut at 100 characters', () => {
  const long = `Rare ${'x'.repeat(145)}`;
  expect(catalogQuery({ rarity: long, set: 'y'.repeat(150) }, 'en', 'cards')).toMatchObject({ rarity: long, set: 'y'.repeat(100) });
  expect(catalogQuery({ type: long, set: 'y'.repeat(150) }, 'en', 'sealed')).toMatchObject({ category: long, set: 'y'.repeat(100) });
  expect(catalogSearch('en', 'cards', { page: 1, filter: 'all', sort: 'set', dir: 'asc', q: '', master: false, rarity: long })).toEqual({ rarity: long });
});

test('highlight marks the match regardless of accents and case', () => {
  expect(highlight('Überraschung', 'uber')).toEqual([{ text: 'Über', mark: true }, { text: 'raschung', mark: false }]);
  expect(highlight('Synthetic Demo Box', 'demo b')).toEqual([{ text: 'Synthetic ', mark: false }, { text: 'Demo B', mark: true }, { text: 'ox', mark: false }]);
  expect(highlight('Pikachu', '')).toEqual([{ text: 'Pikachu', mark: false }]);
  expect(highlight('Pikachu', 'zz')).toEqual([{ text: 'Pikachu', mark: false }]);
});

// Katalog-Sortierung (Spec TCG-27 §2): ein Parameter `sort`, Endung nur für die vom Standard abweichende Richtung.
test('sort with direction: value and reversed sorts in both languages; old addresses unchanged; unknown endings are the default', () => {
  const read = (sort: string, locale: 'de' | 'en', kind: CatalogListKind) => { const s = catalogQuery({ sort }, locale, kind); return [s.sort, s.dir]; };
  expect(read('wert', 'de', 'card')).toEqual(['value', 'desc']);
  expect(read('wert-auf', 'de', 'card')).toEqual(['value', 'asc']);
  expect(read('nummer-ab', 'de', 'card')).toEqual(['number', 'desc']);
  expect(read('name-ab', 'de', 'sealed')).toEqual(['name', 'desc']);
  expect(read('datum-auf', 'de', 'sealed')).toEqual(['date', 'asc']);
  expect(read('set-ab', 'de', 'cards')).toEqual(['set', 'desc']);
  expect(read('value', 'en', 'cards')).toEqual(['value', 'desc']);
  expect(read('value-asc', 'en', 'sealed')).toEqual(['value', 'asc']);
  expect(read('number-desc', 'en', 'card')).toEqual(['number', 'desc']);
  expect(read('date-asc', 'en', 'sealed')).toEqual(['date', 'asc']);
  expect(read('set-desc', 'en', 'cards')).toEqual(['set', 'desc']);
  // Endungen der Standardrichtung, fremde Sprache, unbekannte Schlüssel und Schlüssel einer anderen Liste: Standard der Liste.
  for (const [sort, locale, kind] of [['nummer-auf', 'de', 'card'], ['wert-ab', 'de', 'card'], ['x-ab', 'de', 'card'], ['value-desc', 'en', 'card'], ['number-asc', 'en', 'card'],
    ['wert-auf', 'en', 'card'], ['value-asc', 'de', 'card'], ['datum-auf', 'de', 'card'], ['nummer-ab', 'de', 'sealed'], ['set-ab', 'de', 'card'], ['-ab', 'de', 'card'], ['wert-', 'de', 'card']] as const) {
    const standard = catalogQuery({}, locale, kind);
    expect(read(sort, locale, kind), `${sort} ${kind}`).toEqual([standard.sort, standard.dir]);
  }
  // Bisherige Werte bedeuten dasselbe wie heute.
  expect(read('nummer', 'de', 'card')).toEqual(['number', 'asc']);
  expect(read('name', 'de', 'card')).toEqual(['name', 'asc']);
  expect(read('datum', 'de', 'sealed')).toEqual(['date', 'desc']);
  expect(read('set', 'de', 'cards')).toEqual(['set', 'asc']);
});

test('sort with direction goes back into the address without the default and round-trips for every pair and language', () => {
  const base = { page: 1, filter: 'all', q: '', master: false } as const;
  expect(catalogSearch('de', 'card', { ...base, sort: 'number', dir: 'asc' })).toEqual({});
  expect(catalogSearch('de', 'sealed', { ...base, sort: 'date', dir: 'desc' })).toEqual({});
  expect(catalogSearch('de', 'card', { ...base, sort: 'number', dir: 'desc' })).toEqual({ sort: 'nummer-ab' });
  expect(catalogSearch('de', 'card', { ...base, sort: 'value', dir: 'desc' })).toEqual({ sort: 'wert' });
  expect(catalogSearch('en', 'sealed', { ...base, sort: 'value', dir: 'asc' })).toEqual({ sort: 'value-asc' });
  expect(catalogSearch('en', 'sealed', { ...base, sort: 'date', dir: 'asc' })).toEqual({ sort: 'date-asc' });
  const lists = { card: ['number', 'name', 'value'], cards: ['set', 'name', 'value'], sealed: ['date', 'name', 'value'] } as const;
  for (const locale of ['de', 'en'] as const) for (const [kind, sorts] of Object.entries(lists) as [CatalogListKind, readonly string[]][]) for (const sort of sorts) for (const dir of ['asc', 'desc'] as const) {
    const state = { ...base, sort: sort as 'name', dir };
    const back = catalogQuery(catalogSearch(locale, kind, state), locale, kind);
    expect([back.sort, back.dir], `${locale} ${kind} ${sort} ${dir}`).toEqual([sort, dir]);
    // Geschrieben wird dieselbe Schreibweise wie die Werte des Sortierfelds; die Standardsortierung der Liste gar nicht.
    const written = catalogSearch(locale, kind, state).sort;
    if (written === undefined) expect([sort, dir]).toEqual([catalogQuery({}, locale, kind).sort, catalogQuery({}, locale, kind).dir]);
    else expect(written, `${locale} ${kind} ${sort} ${dir}`).toBe(catalogSortValue(locale, sort as 'name', dir));
  }
});

test('sort options per list: each key with its default direction first; a column head sorts by default, the active one reverses, page 1, filters kept', () => {
  expect(catalogFields('de').sortOptions('card').map(o => o.value)).toEqual(['nummer', 'nummer-ab', 'name', 'name-ab', 'wert', 'wert-auf']);
  expect(catalogFields('en').sortOptions('sealed').map(o => o.value)).toEqual(['date', 'date-asc', 'name', 'name-desc', 'value', 'value-asc']);
  expect(catalogFields('de').sortOptions('cards').map(o => [o.sort, o.dir])).toEqual([['set', 'asc'], ['set', 'desc'], ['name', 'asc'], ['name', 'desc'], ['value', 'desc'], ['value', 'asc']]);
  const state = { page: 4, filter: 'missing', sort: 'number', dir: 'asc', q: 'Pika', master: true, set: 'abc', rarity: 'Rare', category: 'tin' } as const;
  expect(catalogSortTarget(state, 'value')).toEqual({ active: null, target: { ...state, page: 1, sort: 'value', dir: 'desc' } });
  expect(catalogSortTarget(state, 'number')).toEqual({ active: 'asc', target: { ...state, page: 1, sort: 'number', dir: 'desc' } });
  expect(catalogSortTarget({ ...state, sort: 'value', dir: 'asc' }, 'value')).toEqual({ active: 'asc', target: { ...state, page: 1, sort: 'value', dir: 'desc' } });
});

// Mindestwert (Spec TCG-27 §2b): nur die Stufen 1, 5, 10, 50, 100 in Haupteinheit, sonst kein Filter; in jeder Liste, beide Sprachen.
test('minimum value parameter: only the steps count, both languages, every list; round trip through the address', () => {
  for (const kind of ['card', 'cards', 'sealed'] as const) {
    expect(catalogQuery({ mindestwert: '10' }, 'de', kind).minValue, kind).toBe(10);
    expect(catalogQuery({ minvalue: '100' }, 'en', kind).minValue, kind).toBe(100);
  }
  for (const raw of ['0', '2', '10.5', '-5', '1e1', ' 10', 'zehn', '']) expect(catalogQuery({ mindestwert: raw }, 'de', 'card').minValue, raw).toBeUndefined();
  expect(catalogQuery({ minvalue: '10' }, 'de', 'card').minValue).toBeUndefined();
  const state = { page: 1, filter: 'all', sort: 'value', dir: 'desc', q: '', master: false, minValue: 50 } as const;
  expect(catalogSearch('de', 'cards', state)).toEqual({ sort: 'wert', mindestwert: '50' });
  expect(catalogSearch('en', 'sealed', { ...state, sort: 'date' })).toEqual({ minvalue: '50' });
  for (const locale of ['de', 'en'] as const) expect(catalogQuery(catalogSearch(locale, 'card', { ...state, sort: 'number', dir: 'asc' }), locale, 'card').minValue).toBe(50);
  expect(catalogSearch('de', 'card', { ...state, minValue: undefined })).toEqual({ sort: 'wert' });
});
