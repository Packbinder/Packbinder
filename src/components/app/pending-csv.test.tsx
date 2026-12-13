import { NextIntlClientProvider } from 'next-intl';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import de from '../../../messages/de.json';
import en from '../../../messages/en.json';
import { CsvPreview } from './pending-csv';

// Spec CSV §1: Die Vorschau nennt die Anzahlen, je Fehler Zeile und Feld, die ignorierten Spalten und die übersprungenen Zeilen.
const counts = { rows: 9, new: 3, likelyDuplicate: 1, alreadyImported: 2, matched: 1, skippedStatus: 2, errors: 2 };
const result = { status: 'preview' as const, counts, errors: [{ line: 3, field: 'quantity', code: 'INVALID_QUANTITY' }, { line: 5, field: 'price', code: 'INVALID_PRICE' }], ignoredColumns: ['Lieblingsfarbe'], saleColumns: ['Plattform'], profile: null, skippedRows: 0, hints: { price: 0, proxy: 0, variant: 0 } };
const html = (locale: 'de' | 'en' = 'de') => renderToStaticMarkup(<NextIntlClientProvider locale={locale} messages={locale === 'de' ? de : en} timeZone="UTC"><CsvPreview result={result} /></NextIntlClientProvider>);

test('names counts, line and field of each error, ignored columns and skipped rows', () => {
  const text = html();
  expect(text).toContain('3 neu');
  expect(text).toContain('1 wahrscheinlich schon eingetragen');
  expect(text).toContain('2 schon importiert');
  expect(text).toContain('1 im Katalog gefunden');
  expect(text).toContain('2 geöffnete oder verkaufte Zeilen übersprungen');
  expect(text).toContain('2 Zeilen mit Fehler');
  expect(text).toContain('Zeile 3, Menge:');
  expect(text).toContain('Zeile 5, Kaufpreis:');
  expect(text).toContain('Lieblingsfarbe');
  expect(text).toContain('Plattform');
  expect(html('en')).toContain('Line 3, Quantity:');
});

// Spec Fremd-Import §2: Die Vorschau nennt das erkannte Format, zählt ausgelassene Zeilen und die Hinweise an den Zeilen, in beiden Sprachen.
test('names the recognized format, skipped rows and hints; the own format shows none of them', () => {
  const foreign = { ...result, profile: 'collectr' as const, skippedRows: 1, hints: { price: 2, proxy: 1, variant: 3 } };
  const render = (locale: 'de' | 'en') => renderToStaticMarkup(<NextIntlClientProvider locale={locale} messages={locale === 'de' ? de : en} timeZone="UTC"><CsvPreview result={foreign} /></NextIntlClientProvider>);
  const text = render('de');
  expect(text).toContain('Erkannt: Collectr-Export');
  expect(text).toContain('1 Zeile von der Watchlist ausgelassen');
  expect(text).toContain('2 Zeilen mit Kaufpreis ohne Währung');
  expect(text).toContain('1 Zeile als Proxy markiert');
  expect(text).toContain('3 Zeilen mit unbekanntem Druck');
  const english = render('en');
  expect(english).toContain('Recognized: Collectr export');
  expect(english).toContain('3 rows with an unknown print');
  for (const [profile, name] of [['manabox', 'ManaBox-Export'], ['dragonshield', 'Dragon-Shield-Export']] as const)
    expect(renderToStaticMarkup(<NextIntlClientProvider locale="de" messages={de} timeZone="UTC"><CsvPreview result={{ ...result, profile }} /></NextIntlClientProvider>)).toContain(`Erkannt: ${name}`);
  expect(html()).not.toContain('Erkannt');
});
