import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, test, vi } from 'vitest';
import { ItemImage } from './item-image';

// Nachbesserung #76 (6): Ohne DOM im Testlauf spielt der Test den Zustand nach einem Fehlschlag ein, wie React ihn beim Wechsel der
// Adresse behält (gleiche Komponente, neue `src`). Der Fehlschlag gilt nur für die Adresse, an der er auftrat.
const state = vi.hoisted(() => ({ remembered: undefined as unknown }));
vi.mock('react', async importOriginal => {
  const react = await importOriginal<typeof import('react')>();
  return { ...react, useState: (initial: unknown) => state.remembered === undefined ? react.useState(initial) : [state.remembered, () => {}] };
});
afterEach(() => { state.remembered = undefined; });

test('after the catalog image failed, a new address (own photo) shows the image; the failed address keeps the placeholder', () => {
  // Zustand nach `onError` des Katalogbilds: mit Wahrheitswert (bisher) oder mit der Adresse.
  for (const remembered of [true, '/api/images/catalog/i1/small']) {
    state.remembered = remembered;
    expect(renderToStaticMarkup(<ItemImage src="/api/photos/e1?v=abc" alt="Box" kind="sealed" />)).toContain('src="/api/photos/e1?v=abc"');
  }
  state.remembered = '/api/images/catalog/i1/small';
  expect(renderToStaticMarkup(<ItemImage src="/api/images/catalog/i1/small" alt="Box" kind="sealed" />)).not.toContain('<img');
});
