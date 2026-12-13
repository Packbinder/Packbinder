import { expect, test } from 'vitest';
import { archiveHref, listView } from './archive-view';

// Codeprüfung 02.11.2026 (medium): der Archivlink der Kartenliste führt ins Kartenarchiv, nicht ins Produktarchiv.
test('the archive link follows the kind of the list', () => {
  expect(archiveHref('card')).toEqual({ pathname: '/collection/cards', query: { archiv: '1' } });
  expect(archiveHref('sealed')).toEqual({ pathname: '/collection/sealed', query: { archiv: '1' } });
  expect(archiveHref('card', 'demo-game')).toEqual({ pathname: '/collection/[game]/cards', params: { game: 'demo-game' }, query: { archiv: '1' } });
  expect(archiveHref('sealed', 'demo-game')).toEqual({ pathname: '/collection/[game]/sealed', params: { game: 'demo-game' }, query: { archiv: '1' } });
  expect(listView(archiveHref('card').query.archiv)).toBe('archive');
});

// Spec Bestellt §2: Die bestellten Posten stehen unter `?archiv=bestellt`, nicht im Archiv ohne Filter.
test('the ordered view has its own parameter', () => {
  expect(listView('bestellt')).toBe('ordered');
  expect(listView('1')).toBe('archive');
});
