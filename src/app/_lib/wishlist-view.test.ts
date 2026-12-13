import { expect, test } from 'vitest';
import { wishlistQuery, wishlistSearch } from './wishlist-view';

test('reads page, game and sort from the address in the language of the page; invalid values fall back', () => {
  expect(wishlistQuery({ seite: '2', spiel: 'demo-game', sort: 'preis' }, 'de')).toEqual({ page: 2, game: 'demo-game', sort: 'price', reached: false });
  expect(wishlistQuery({ page: '3', game: 'x', sort: 'price' }, 'en')).toEqual({ page: 3, game: 'x', sort: 'price', reached: false });
  expect(wishlistQuery({ page: '-1', sort: 'preis' }, 'en')).toEqual({ page: 1, game: '', sort: 'date', reached: false });
  expect(wishlistQuery({ ziel: '1' }, 'de').reached).toBe(true);
  expect(wishlistQuery({ target: '1' }, 'en').reached).toBe(true);
  expect(wishlistQuery({ ziel: '0' }, 'de').reached).toBe(false);
  expect(wishlistQuery({ seite: ['4', '5'], spiel: ['a', 'b'] }, 'de')).toEqual({ page: 4, game: 'a', sort: 'date', reached: false });
});

test('writes only what differs from the default', () => {
  expect(wishlistSearch('de', { page: 1, game: '', sort: 'date', reached: false })).toEqual({});
  expect(wishlistSearch('de', { page: 2, game: 'x', sort: 'price', reached: true })).toEqual({ seite: '2', spiel: 'x', sort: 'preis', ziel: '1' });
  expect(wishlistSearch('en', { page: 2, game: 'x', sort: 'name', reached: false })).toEqual({ page: '2', game: 'x', sort: 'name' });
});
