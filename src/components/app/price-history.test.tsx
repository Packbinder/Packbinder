import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import de from '../../../messages/de.json';
import { PriceHistory, type PriceHistoryData } from './price-history';
import { hasHistoryData } from './price-history-points';

const html = (node: ReactNode) => renderToStaticMarkup(<NextIntlClientProvider locale="de" messages={de} timeZone="UTC">{node}</NextIntlClientProvider>);
type Suspect = { day: string; minor: number; counted: number | null; reference: 'avg7' | 'avg30' | 'v2' };
const data = (points: { day: string; minor: number | null }[], periods: { from: string; to: string | null }[], okDays: string[], suspects: Suspect[] = [], rebuiltSince: string | null = null): PriceHistoryData =>
  ({ series: [{ source: 'cardmarket', sourceName: 'Cardmarket', currency: 'EUR', externalId: '1', field: 'trend', rebuiltSince, periods, points, suspects, okDays }] });
const days = (...n: number[]) => n.map(d => `2026-11-${String(d).padStart(2, '0')}`);

test('the line shows the raw value incl. a confirmed jump; fetch gaps break it; marks are text outside the image', () => {
  const out = html(<PriceHistory name="Probekarte" data={data(
    [{ day: '2026-11-01', minor: 100 }, { day: '2026-11-03', minor: 300 }],
    [{ from: '2026-11-01', to: null }], days(1, 2, 3, 4, 6, 7),
    [{ day: '2026-11-03', minor: 300, counted: 120, reference: 'avg7' }], '2026-11-01',
  )} />);
  // Keine Quellennamen im Verlauf; die nennt die Fußzeile der Seite (Spec Preise §7.7b).
  expect(out).toContain('aria-label="Preisverlauf von Probekarte: 2 Werte von 01.11.2026 bis 07.11.2026');
  expect(out).not.toContain('Cardmarket');
  // Zwei durchgehende Abschnitte (der 05.11. hat keinen Abruf); der erste mit senkrechtem Übergang von 1,00 € auf 3,00 €.
  const paths = [...out.matchAll(/<path d="([^"]+)"/g)].map(m => m[1]);
  expect(paths).toHaveLength(2);
  expect(paths[0].match(/L /g)).toHaveLength(3);
  expect(out).toContain('<circle ');
  // Die Marke steht als Text außerhalb von role="img".
  const image = out.slice(out.indexOf('<svg'), out.indexOf('</svg>'));
  expect(image).not.toContain('Ausreißer am');
  expect(out).toContain('aria-label="Gehaltene Ausreißer"');
  expect(out).toContain('Ausreißer am 03.11.2026 gehalten: Quelle meldet 3,00\u00a0€, gezählt wird der 7-Tage-Durchschnitt 1,20\u00a0€.');
  expect(out).toContain('Neu aufgebaut seit 01.11.2026');
});

test('table view lists raw value and marks per day; no data renders nothing', () => {
  const held = data([{ day: '2026-11-01', minor: 150 }, { day: '2026-11-02', minor: 1500 }], [{ from: '2026-11-01', to: null }], days(1, 2), [{ day: '2026-11-02', minor: 1500, counted: 150, reference: 'avg30' }]);
  const out = html(<PriceHistory name="Karte" data={held} />);
  expect(out).toContain('aria-pressed="false"'); expect(out).not.toContain('<table');
  const table = html(<PriceHistory name="Karte" table data={held} />);
  expect(table).toContain('<table');
  expect(table).toMatch(/02\.11\.2026<\/td><td[^>]*>15,00\u00a0€<\/td><td[^>]*>Ausreißer am 02\.11\.2026 gehalten: Quelle meldet 15,00\u00a0€, gezählt wird der 30-Tage-Durchschnitt 1,50\u00a0€\./);
  expect(hasHistoryData(held)).toBe(true);
  expect(hasHistoryData(data([], [], []))).toBe(false);
  expect(html(<PriceHistory name="Karte" data={null} />)).toBe('');
});

test('a mark taken over from a version 2 file names the value counted then, or no value', () => {
  const kept = html(<PriceHistory name="Karte" table data={data([{ day: '2026-11-01', minor: 1500 }], [{ from: '2026-11-01', to: null }], days(1), [{ day: '2026-11-01', minor: 1500, counted: null, reference: 'v2' }])} />);
  expect(kept).toContain('Ausreißer am 01.11.2026 gehalten: Quelle meldet 15,00 €, gezählt wurde kein Wert.');
});
