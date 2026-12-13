import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import de from '../../../messages/de.json';
import { CollectionChart, valueTicks, type ChartPoint } from './collection-chart';
import { CardList, SealedList, SetGroup, type CardRow, type SetHeadData } from './entry-list';
import { AfterDiscount, DiscountNote, KpiPanel, Money, PriceNotice, type Totals } from './value';
import { ValueTile } from './value-tile';

const html = (node: ReactNode) => renderToStaticMarkup(<NextIntlClientProvider locale="de" messages={de} timeZone="UTC">{node}</NextIntlClientProvider>);
const text = (out: string) => out.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

const base: CardRow = { id: 'r1', game: 'Demo', set: 'Set', setCode: 'S', number: '1', name: 'Karte', variant: 'Normal', language: 'DE', condition: 'NM',
  quantity: 1, values: [{ currency: 'EUR', basis: 'none', valueMinor: null, differenceMinor: null }], costMinor: null, purchaseCurrency: 'EUR', offersHref: null };
const eur = (basis: 'market' | 'purchase' | 'none', valueMinor: number | null, differenceMinor: number | null) => [{ currency: 'EUR', basis, valueMinor, differenceMinor }];

test('list rows: a gift costs 0 € but has no value; switched-off games greyed; retired marked; one link per entry', () => {
  const out = html(<CardList caption="x" rows={[
    { ...base, id: 'gift', name: 'Geschenk', costMinor: 0, gift: true, offersHref: 'https://example.test/gift' },
    { ...base, id: 'off', name: 'Aus', costMinor: 800, disabled: true },
    { ...base, id: 'old', name: 'Alt', values: eur('market', 500, 200), costMinor: 300, retired: true, offersHref: 'https://example.test/old' },
  ]} />);
  const plain = text(out);
  expect(plain).toMatch(/0,00\s€\s*verdeckt\s*geschenkt/);
  expect(plain).toContain('kein Wert');
  expect(plain).toContain('Spiel aus');
  expect(out).not.toMatch(/opacity-70/);
  expect(plain).toContain('nicht mehr im Katalog');
  expect(out).toContain('href="https://example.test/gift"');
  expect(out).toContain('href="https://example.test/old"');
  // Ohne Link keine Schaltfläche „Angebote“.
  expect(out.match(/Angebote für Aus ansehen/g)).toBeNull();
  // Ein fehlender Wert ist nie 0 €: nur der geschenkte Einstand trägt 0,00 €.
  expect(plain.match(/(?<![\d.])0,00\s€/g)).toHaveLength(2);
});

test('sealed rows: empty set leaves no dangling comma, own product marked', () => {
  const plain = text(html(<SealedList caption="x" rows={[{ ...base, id: 's', name: 'Box', category: 'Booster', set: '', condition: 'sealed', own: true }]} />));
  expect(plain).toContain('Demo, Booster');
  expect(plain).not.toContain('Booster,');
  expect(plain).toContain('eigenes Produkt');
});

const totals: Totals = { valueMinor: null, marketMinor: 0, fallbackMinor: 0, fallbackPieces: 0, withoutValue: 2, costMinor: null, differenceMinor: null, comparablePieces: 0, pieces: 2, priceDay: '2026-10-20', currency: 'EUR' };

test('card rows: an own card without set and number leaves no dangling comma', () => {
  const out = html(<CardList caption="x" rows={[{ id: 'own', game: 'Demo', set: '', setCode: '', number: '', name: 'Eigene Karte', variant: 'Normal', language: 'EN', condition: 'NM', quantity: 1, values: [], costMinor: null, purchaseCurrency: 'EUR' }]} />);
  expect(out.replace(/<[^>]+>/g, '')).not.toMatch(/Demo,\s*(Set\s*)?(Nr\.\s*)?(Normal|Eigene)/);
});

test('cost without any known purchase price is no value, not 0 €; difference names its basis', () => {
  const plain = text(html(<KpiPanel title="Karten" totals={[totals]} />));
  expect(plain).toContain('Einstand kein Wert');
  expect(plain).toContain('über 0 von 2 Stücken');
  expect(plain).not.toMatch(/0,00\s€/);
});

test('price notice after a failed fetch names the last valid day', () => {
  expect(text(html(<PriceNotice totals={[{ ...totals, hints: ['fetch-failed'] }]} />))).toContain('Es gilt der Stand vom 20.10.2026');
  expect(html(<PriceNotice totals={[totals]} />)).toBe('');
});

test('chart table: gaps stay gaps, source off is named, no valued piece is no value, data as of per day', () => {
  const point = (day: string, patch: Partial<ChartPoint>): ChartPoint => ({ day, valueMinor: 1500, marketMinor: 1500, fallbackMinor: null, costMinor: 1000, withoutValue: 0, sourceOff: false, priceDay: day, ...patch });
  const series = [
    point('2026-10-18', { priceDay: '2026-10-17' }),
    // 2026-10-19 fehlt: kein Stand.
    point('2026-10-20', { marketMinor: null, fallbackMinor: 900, valueMinor: 900, sourceOff: true, priceDay: null }),
    point('2026-10-21', { valueMinor: null, marketMinor: null, withoutValue: 2 }),
  ];
  const out = html(<CollectionChart series={[{ currency: 'EUR', points: { both: series, cards: series, sealed: [] } }]} end="2026-10-21" />);
  const rows = [...out.matchAll(/<tr[^>]*>(.*?)<\/tr>/g)].map(m => text(m[1]).trim());
  expect(rows.find(r => r.startsWith('19.10.2026'))).toBe('19.10.2026 Lücken: Tage ohne Stand');
  expect(rows.find(r => r.startsWith('20.10.2026'))).toMatch(/Quelle aus/);
  expect(rows.find(r => r.startsWith('21.10.2026'))).toMatch(/^21\.10\.2026 kein Wert kein Wert/);
  expect(rows.find(r => r.startsWith('18.10.2026'))).toMatch(/17\.10\.2026$/);
  expect(text(out)).not.toMatch(/(?<![\d.])0,00\s€/);
  // Der scrollbare Bereich der Tabelle ist per Tastatur erreichbar und benannt (axe scrollable-region-focusable).
  expect(out).toMatch(/<div[^>]*role="region"[^>]*aria-label="Werte als Tabelle"[^>]*tabindex="0"/);
});

test('value labels stay distinct in both languages; amounts never wrap inside', async () => {
  for (const messages of [de, (await import('../../../messages/en.json')).default]) {
    const v = messages.value;
    expect(new Set([v.value, v.market, v.purchaseFallback, v.cost]).size).toBe(4);
  }
  expect(html(<Money minor={-1046} currency="EUR" signed />)).toMatch(/class="[^"]*whitespace-nowrap/);
});

// Nachbesserung PR #37 (Spec §7.1): jede Summe aufgeschlüsselt; Kacheln mit Quelle und Datenstand; Tabelle mit Quelle.
const mixed: Totals = { valueMinor: 11092, marketMinor: 7092, fallbackMinor: 4000, fallbackPieces: 1, withoutValue: 1, costMinor: 6500, differenceMinor: 2819, comparablePieces: 4, pieces: 6, priceDay: '2026-10-22', currency: 'EUR', notableDay: '2026-10-22' };

// Preise T4.7 (Spec §7.7b): keine Quellennamen an Summen; der Datenstand nur, wenn er auffällt (`notableDay`).
test('every sum shows market value and purchase fallback; a notable data date, never a source name', () => {
  for (const node of [<KpiPanel key="k" title="Karten" totals={[mixed]} />, <ValueTile key="t" title="Demo" totals={[mixed]} />]) {
    const plain = text(html(node));
    expect(plain).toMatch(/Marktwert 70,92\s€/);
    expect(plain).toMatch(/Kaufpreis-Ersatz 40,00\s€/);
    expect(plain).toContain('1 Stück ohne Wert');
    expect(plain).toContain('Stand: 22.10.2026');
    expect(plain).not.toContain('Preisdaten');
  }
  expect(text(html(<ValueTile title="Demo" totals={[{ ...mixed, notableDay: null }]} />))).not.toContain('Stand:');
  // Auch ohne Kaufpreis-Ersatz steht der Marktwert ausdrücklich da.
  expect(text(html(<ValueTile title="Demo" totals={[{ ...mixed, valueMinor: 7092, fallbackMinor: 0, fallbackPieces: 0 }]} />))).toMatch(/Marktwert 70,92\s€ Kaufpreis-Ersatz 0,00\s€/);
});

test('chart: unknown cost is no value, the table names no source (Spec §7.7b)', () => {
  const series: ChartPoint[] = [{ day: '2026-10-21', valueMinor: 700, marketMinor: 700, fallbackMinor: null, costMinor: null, withoutValue: 0, sourceOff: false, priceDay: '2026-10-21' }];
  const out = html(<CollectionChart series={[{ currency: 'EUR', points: { both: series, cards: series, sealed: [] } }]} end="2026-10-21" />);
  const rows = [...out.matchAll(/<tr[^>]*>(.*?)<\/tr>/g)].map(m => text(m[1]).trim());
  expect(rows.find(r => r.startsWith('21.10.2026'))).toBe('21.10.2026 7,00 € 7,00 € kein Wert 0 21.10.2026');
  expect(text(out)).not.toContain('Preisdaten');
});

// Schlussleser M5, Punkt 4: Bei flachem Verlauf hatte die Y-Achse gleiche Beschriftungen („25 €“ mehrfach).
test('value axis: whole-euro ticks with a margin, never two equal labels', () => {
  const label = (minor: number) => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(minor / 100);
  const unique = (ticks: number[]) => new Set(ticks.map(label)).size === ticks.length;
  expect(valueTicks([2500, null, 2500, 2500])).toEqual([2400, 2500, 2600]);
  expect(valueTicks([0, 0])).toEqual([0, 100]);
  expect(valueTicks([null, null])).toBeUndefined();
  for (const values of [[2500, 2510], [3000, 3725, 2500], [123_400, 567_800], [99, 101], [1, 2]]) {
    const ticks = valueTicks(values)!;
    expect(unique(ticks), String(values)).toBe(true);
    expect(ticks.length, String(values)).toBeGreaterThanOrEqual(2);
    expect(ticks[0]).toBeLessThanOrEqual(Math.min(...values));
    expect(ticks.at(-1)).toBeGreaterThanOrEqual(Math.max(...values));
  }
});

// Plan Preise T4.7a: Beträge nach der Währung des Werts und der Sprache der Seite, nie fest EUR.
test('money follows the currency of the value and the locale of the page', async () => {
  const en = (await import('../../../messages/en.json')).default;
  const inLocale = (locale: 'de' | 'en', node: ReactNode) => text(renderToStaticMarkup(<NextIntlClientProvider locale={locale} messages={locale === 'de' ? de : en} timeZone="UTC">{node}</NextIntlClientProvider>)).trim();
  expect(inLocale('de', <Money minor={1250} currency="EUR" />)).toMatch(/^12,50\s€$/);
  expect(inLocale('de', <Money minor={1250} currency="USD" />)).toMatch(/^12,50\s\$$/);
  expect(inLocale('en', <Money minor={1250} currency="USD" />)).toBe('$12.50');
  expect(inLocale('en', <Money minor={1250} currency="EUR" />)).toBe('€12.50');
  expect(inLocale('en', <Money minor={-305} currency="USD" signed />)).toBe('-$3.05');
});

test('list rows show each account currency separately, cost in the purchase currency, never a sum', () => {
  const plain = text(html(<CardList caption="x" rows={[{ ...base, id: 'en', name: 'Englisch', purchaseCurrency: 'USD', costMinor: 1000, values: [
    { currency: 'EUR', basis: 'market', valueMinor: 1234, differenceMinor: null },
    { currency: 'USD', basis: 'market', valueMinor: 3950, differenceMinor: 2950 },
  ] }]} />));
  expect(plain).toMatch(/12,34\s€/);
  expect(plain).toMatch(/39,50\s\$/);
  expect(plain).toMatch(/10,00\s\$/);
  expect(plain).toMatch(/\+29,50\s\$/);
  expect(plain).not.toMatch(/51,84/);
});

test('a purchase in a currency the account does not show: cost in its own currency, no difference, a hint instead', () => {
  const plain = text(html(<CardList caption="x" rows={[{ ...base, id: 'eur', name: 'Euro-Kauf', purchaseCurrency: 'EUR', costMinor: 500, values: [
    { currency: 'USD', basis: 'market', valueMinor: 3950, differenceMinor: null },
  ] }]} />));
  expect(plain).toMatch(/5,00\s€/);
  expect(plain).toMatch(/39,50\s\$/);
  expect(plain).toContain('Kaufpreis in EUR, keine Differenz');
});

// Preise T4.7 (Spec §7.7b): ganz unten eine kleine Zeile mit den Quellen der Seite und ein (i), per Tastatur erreichbar und benannt.
test('price footer: short source names and an (i) button with a label; nothing without notes', async () => {
  const { PriceFooter } = await import('./price-footer');
  const notes = [{ id: 'cardmarket', name: 'Cardmarket', currency: 'EUR', attribution: { de: 'Preisdaten: Cardmarket', en: 'Price data: Cardmarket' }, day: '2026-10-22' },
    { id: 'tcgcsv', name: 'TCGplayer', currency: 'USD', attribution: { de: 'Preisdaten: TCGplayer über TCGCSV', en: 'Price data: TCGplayer via TCGCSV' }, day: '2026-10-21' }];
  const out = html(<PriceFooter notes={notes} />);
  expect(text(out)).toContain('Preise: Cardmarket · TCGplayer');
  expect(out).toMatch(/<button[^>]*aria-label="Herkunft der Preise"/);
  expect(out).toMatch(/<button[^>]*type="button"/);
  expect(html(<PriceFooter notes={[]} />)).toBe('');
});

// Spec Karten §3: Tage mit übernommenem Wertverlauf nennt die Fußzeile mit dem letzten Tag, auch ohne Quellen; nie am Wert.
test('the footer names the value history from the move with its last day, also without price sources', async () => {
  const { PriceFooter } = await import('./price-footer');
  const notes = [{ id: 'cardmarket', name: 'Cardmarket', currency: 'EUR', day: '2026-10-20', attribution: { de: 'Preisdaten: Cardmarket', en: 'Price data: Cardmarket' } }];
  expect(text(html(<PriceFooter notes={[]} importedUntil="2026-10-26" />)).trim()).toBe('Wertverlauf bis 26.10.2026 aus dem Umzug');
  const both = text(html(<PriceFooter notes={notes} importedUntil="2026-10-26" />));
  expect(both).toContain('Wertverlauf bis 26.10.2026 aus dem Umzug'); expect(both).toContain('Preise: Cardmarket');
  expect(text(html(<PriceFooter notes={notes} />))).not.toContain('Umzug');
});

// Gegenlesen PR #51, medium 5: das Zeichen am Kaufpreis ist die Währung, die gespeichert wird, nicht die erste Kontowährung.
test('the price currency shows the currency that will be saved', async () => {
  const { PriceCurrency } = await import('./entry-save');
  expect(text(html(<PriceCurrency id="p" currencies={['EUR']} value="USD" />)).trim()).toBe('$');
  expect(text(html(<PriceCurrency id="p" currencies={['EUR']} value="EUR" />)).trim()).toBe('€');
  expect(text(html(<PriceCurrency id="p" currencies={['EUR']} defaultValue="USD" />)).trim()).toBe('$');
});

// Gegenlesen #80: Der Set-Kopf nennt den Kaufpreis-Ersatz, sobald einer darin steckt; ohne Ersatz bleibt der Wert sichtbar.
test('the set head covers its value as soon as a purchase fallback is part of it', () => {
  const totals = (fallbackPieces: number): Totals => ({ valueMinor: 2500, marketMinor: 2500 - fallbackPieces * 100, fallbackMinor: fallbackPieces * 100, fallbackPieces, withoutValue: 0, costMinor: 1000, differenceMinor: 1500, comparablePieces: 1, pieces: 2, priceDay: null, currency: 'EUR' });
  const head = (fallbackPieces: number) => ({ title: 'Synthetic', totals: [totals(fallbackPieces)] }) as unknown as SetHeadData;
  const covered = (out: string) => [...out.matchAll(/data-sensitive-value[^>]*>([^<]*)</g)].map(m => m[1].replace(/\s/g, ' '));
  expect(covered(html(<SetGroup head={head(1)}>{null}</SetGroup>))).toContain('25,00 €');
  expect(covered(html(<SetGroup head={head(0)}>{null}</SetGroup>))).not.toContain('25,00 €');
});

// Gegenlesen #80: Die erste Antwort kennt den Privatmodus nur über CSS; Legende und Tabelle tragen deshalb die Marke schon im Server-HTML.
test('the chart marks the legend entry and the table columns for the cover in the server HTML', () => {
  const point = { day: '2026-10-20', valueMinor: 2000, marketMinor: 1500, fallbackMinor: 500, costMinor: 1000, withoutValue: 0, priceDay: '2026-10-20' } as ChartPoint;
  const out = html(<CollectionChart series={[{ currency: 'EUR', points: { both: [point], cards: [point], sealed: [] } }]} end="2026-10-21" />);
  expect(out).toMatch(/<li [^>]*data-sensitive-block[^>]*>(?:(?!<\/li>).)*Einstand/);
  expect(out.match(/<th [^>]*data-sensitive-block/g)).toHaveLength(3);
  expect(out.match(/<td [^>]*data-sensitive-block/g)!.length).toBeGreaterThanOrEqual(3);
});

// Gegenlesen #80: Ein Tag ganz aus Kaufpreis-Ersatz ist der Einstand; auch sein Wert in der Tabelle trägt die Marke.
test('the chart table covers a day value made of the purchase fallback only', () => {
  const point = (day: string, marketMinor: number, fallbackMinor: number) => ({ day, valueMinor: marketMinor + fallbackMinor, marketMinor, fallbackMinor, costMinor: 1000, withoutValue: 0, priceDay: day }) as ChartPoint;
  const points = [point('2026-10-19', 0, 2100), point('2026-10-20', 2200, 0)];
  const out = html(<CollectionChart series={[{ currency: 'EUR', points: { both: points, cards: points, sealed: [] } }]} end="2026-10-21" />);
  const covered = [...out.matchAll(/data-sensitive-value[^>]*>([^<]*)</g)].map(m => m[1].replace(/\s/g, ' '));
  expect(covered).toContain('21,00 €');
  expect(covered).not.toContain('22,00 €');
});

// Spec Abschlag §3: „nach Abschlag“ in der Fußzeile mit Link zur Einstellung; die Zeile nennt Marktwert und Faktor.
test('the footer names the discount with a link to the setting, only when it is on', async () => {
  const { PriceFooter } = await import('./price-footer');
  const notes = [{ id: 'cardmarket', name: 'Cardmarket', currency: 'EUR', day: '2026-10-20', attribution: { de: 'Preisdaten: Cardmarket', en: 'Price data: Cardmarket' } }];
  expect(text(html(<PriceFooter notes={notes} discounted />))).toContain('nach Abschlag');
  expect(text(html(<PriceFooter notes={notes} />))).not.toContain('nach Abschlag');
  expect(html(<AfterDiscount />)).toContain('nach Abschlag');
  expect(html(<DiscountNote marketMinor={1000} percent={42.5} currency="EUR" />)).toContain('42,5');
  expect(text(html(<DiscountNote marketMinor={1000} percent={42.5} currency="EUR" />))).toMatch(/Marktwert 10,00.€ × 42,5 %/);
});

// Spec Grading §2 und §3: Kennzeichen in Tabelle und Kachel, Zertifikat in den Details, Hinweis am Wert; `other` zeigt nur die Note.
test('graded rows show the mark, the certificate and that the value has no grading premium', () => {
  const plain = text(html(<CardList caption="x" rows={[
    { ...base, id: 'psa', name: 'Bewertet', values: eur('market', 500, null), grade: { company: 'PSA', label: '10', cert: 'c-1' } },
    { ...base, id: 'other', name: 'Andere', values: eur('none', null, null), grade: { company: 'other', label: 'Black Label', cert: null } },
    { ...base, id: 'raw', name: 'Roh', values: eur('market', 500, null) },
  ]} />));
  // Einmal in der Kachel, einmal in der Tabelle.
  expect(plain.match(/PSA 10/g)).toHaveLength(2);
  expect(plain.match(/Zertifikat c-1/g)).toHaveLength(2);
  expect(plain.match(/Black Label/g)).toHaveLength(2);
  expect(plain).not.toContain('other Black Label');
  // Nur am Posten mit Marktwert.
  expect(plain.match(/Wert ohne Grading-Aufschlag/g)).toHaveLength(2);
});

// Die Überschrift der Kachel kürzt lange Namen ab; das Kennzeichen darf dabei nicht mit verschwinden.
test('in the tile the mark stands outside the truncated title', () => {
  const out = html(<CardList caption="x" rows={[{ ...base, name: 'Karte mit sehr langem Namen', grade: { company: 'PSA', label: '10', cert: null } }]} />);
  expect(out.match(/<h3[^>]*>.*?<\/h3>/)![0]).not.toContain('PSA 10');
});

test('opening is a row action for active products; archived content remains with the name', () => {
  const active = html(<SealedList caption="x" rows={[{ ...base, status: 'active', category: 'Booster', condition: 'sealed', opening: <button>Öffnen</button> }]} />);
  expect(active).toMatch(/<td[^>]*>[^]*?<div[^>]*>[^]*?Öffnen[^]*?<\/td>/);
  // In der Tabellenfassung gehört Öffnen in die Aktionsspalte, hinter den Richtwert.
  const row = active.slice(active.indexOf('<tbody'));
  expect(row.indexOf('Öffnen')).toBeGreaterThan(row.indexOf('kein Wert'));
  const archive = html(<SealedList caption="x" rows={[{ ...base, status: 'opened', category: 'Booster', condition: 'sealed', opening: <p>Inhalt der Öffnung</p> }]} />);
  const archivedRow = archive.slice(archive.indexOf('<tbody'));
  expect(archivedRow.indexOf('Inhalt der Öffnung')).toBeLessThan(archivedRow.indexOf('kein Wert'));
});
