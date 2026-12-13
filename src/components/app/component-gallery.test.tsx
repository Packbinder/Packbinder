import { globSync, readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { expect, test } from 'vitest';
import de from '../../../messages/de.json';
import { ComponentGallery, GALLERY_EXAMPLES, GALLERY_EXCEPTIONS } from './component-gallery';

test('all registered examples render and every UI export is accounted for', () => {
  const out = renderToStaticMarkup(<NextIntlClientProvider locale="de" messages={de}><ComponentGallery entryExample={<span>Zeile</span>} /></NextIntlClientProvider>);
  for (const item of GALLERY_EXAMPLES) expect(out).toContain(`data-gallery-id="${item.id}"`);
  for (const id of ['entry', 'form-error', 'contrast', 'empty-note']) expect(out).toContain(`data-gallery-id="${id}"`);
  for (const file of globSync('src/components/ui/*.tsx')) {
    const exports = [...readFileSync(file, 'utf8').matchAll(/export (?:function|const) (\w+)/g)].map(m => m[1]);
    for (const name of exports) expect([...GALLERY_EXAMPLES.flatMap(e => e.component.split(', ')), ...Object.keys(GALLERY_EXCEPTIONS)], name).toContain(name);
  }
  for (const name of ['PageHeader', 'Section', 'Money', 'BasisBadge', 'Field', 'EmptyState', 'ErrorState', 'ListSkeleton', 'LinkTile', 'RowHead', 'SegmentNav', 'SortHead', 'TextLink', 'QuantityStepper']) expect(GALLERY_EXAMPLES.flatMap(e => e.component.split(', '))).toContain(name);
});
