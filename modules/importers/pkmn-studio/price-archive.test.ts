import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { expect, test, vi } from 'vitest';
import { priceViews } from '../../../tests/helpers/price-file';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { openPriceFileRead } from '../../../src/core/db/prices/file';
import { priceArchiveMappings } from '../../../src/core/modules/price-archives';
import { importPriceArchive } from '../../../src/core/pricing/archive';
import type { IdMap } from './id-map';
import { cmGuideArchive, pkmnCmGuideArchive, pptUsdMapper } from './price-archive';
vi.mock('./id-map', async importOriginal => {
  const actual = await importOriginal<typeof import('./id-map')>();
  const { fileURLToPath } = await import('node:url');
  return { ...actual, loadIdMap: () => actual.loadIdMap(fileURLToPath(new URL('./synthetic-id-map.jsonl.gz', import.meta.url))) };
});
const tmp = useTmpDir(); const cleanup = useCleanup();

// Plan Umzug A2: Zuordnung `cm_guide` aus PKMN Studio; synthetisches Archiv mit allen Quellen und Objekttypen von `price_history`
// (docs/HISTORIEN-INVENTAR.md im PKMN-Repo, Quellenmatrix A.1), erfundene IDs und Preise.
const ids: IdMap = {
  cards: new Map([['zz1-1', 900001], ['zz1-2', 900002], ['zz1-3', 900003], ['zz1-4', 900003], ['zz1-5', 900010]]),
  products: new Map([[71, { cm: 800001, lang: 'DE' }], [72, { cm: 800001, lang: 'EN' }], [73, { cm: 900010, lang: 'EN' }]]),
};
const HEADER = 'id,item_id,item_type,price,currency,source,price_type,variant,snapshot_date,recorded_at,user_id';
let n = 0;
const row = (itemId: string, itemType: string, price: number, source: string, priceType: string, variant: string, day = '2026-07-01', currency = 'EUR') =>
  [++n, itemId, itemType, price, currency, source, priceType, variant, `${day} 06:00:00+00`, `${day} 06:00:01+00`, ''].join(',');

test('only cm_guide lands: cards by variant into trend and trend-holo, sealed into trend; everything else is counted by reason', async () => {
  const file = join(tmp(), 'archiv.csv.gz');
  writeFileSync(file, gzipSync([HEADER,
    // Landet: Karte normal (zwei Tage), Karte holo, Sealed (zwei Sprachen desselben Cardmarket-Produkts, gleicher Wert).
    row('zz1-1', 'catalog_card', 1.5, 'cm_guide', 'fair', 'normal'), row('zz1-1', 'catalog_card', 1.75, 'cm_guide', 'fair', 'normal', '2026-07-02'),
    row('zz1-1', 'catalog_card', 4, 'cm_guide', 'fair', 'holo'), row('71', 'catalog', 30, 'cm_guide', 'cardmarket', ''), row('72', 'catalog', 30, 'cm_guide', 'cardmarket', ''),
    // Normal-Wert durch den Holo-Wert ersetzt (gleicher Wert am selben Tag): verworfen, die Normal-Reihe behält 1,75.
    row('zz1-1', 'catalog_card', 4, 'cm_guide', 'fair', 'normal', '2026-07-03'), row('zz1-1', 'catalog_card', 4, 'cm_guide', 'fair', 'holo', '2026-07-03'),
    // cm_guide, aber keine eindeutige Reihe.
    row('zz1-2', 'catalog_card', 2, 'cm_guide', 'fair', 'reverse_holo'), row('zz1-2', 'catalog_card', 2, 'cm_guide', 'fair', ''),
    row('zz1-2', 'catalog_card', 2, 'cm_guide', 'cardmarket', 'normal'), row('71', 'catalog', 31, 'cm_guide', 'fair', ''), row('71', 'catalog', 31, 'cm_guide', 'cardmarket', 'normal'),
    row('zz1-3', 'catalog_card', 3, 'cm_guide', 'fair', 'normal'), row('zz1-5', 'catalog_card', 3, 'cm_guide', 'fair', 'normal'), row('73', 'catalog', 3, 'cm_guide', 'cardmarket', ''),
    row('zz9-9', 'catalog_card', 3, 'cm_guide', 'fair', 'normal'), row('99', 'catalog', 3, 'cm_guide', 'cardmarket', ''), row('x', 'catalog', 3, 'cm_guide', 'cardmarket', ''),
    row('900001', 'card_catalog', 3, 'cm_guide', 'fair', 'normal'),
    // Andere Quellen: gesperrt auf der gemeinsamen Instanz (ADR 0001) oder Nutzerdaten.
    row('zz1-1', 'catalog_card_usd', 3, 'ppt_usd', 'fair', 'normal', '2026-07-01', 'USD'), row('71', 'catalog', 3, 'tcg_go_history', 'fair', ''),
    row('900001', 'card_catalog', 3, 'tcg_go_history', 'fair', ''), row('71', 'catalog', 3, 'aggregated', 'fair', ''), row('zz1-1', 'catalog_card', 3, 'tcgdex', 'fair', 'normal'),
    row('zz1-1', 'catalog_card', 3, 'pokemon-tcg', 'fair', 'normal'), row('zz1-1', 'catalog_card', 3, 'cardmarket', 'fair', 'normal'), row('zz1-1', 'grading', 3, 'pricecharting', 'psa10', ''),
    row('101', 'card', 3, 'local-tcg-cards', 'fair', 'normal'), row('102', 'product', 3, 'manual', 'fair', ''), row('103', 'product', 3, 'catalog', 'fair', ''),
  ].join('\n') + '\n'));
  const dir = join(tmp(), 'prices');
  const result = await importPriceArchive(dir, { mapping: cmGuideArchive(ids), file, timezone: 'UTC', now: new Date('2026-10-26T10:00:00Z') });
  expect(result).toMatchObject({ game: 'pokemon', source: 'cardmarket', rows: 30, points: 5, duplicates: 1, written: { series: 3, changes: 4, periods: 3 }, skipped: {
    'holo-substitute': 1, 'other-source': 11, 'other-variant': 3, 'other-price-type': 2, 'ambiguous-id': 3, unmapped: 3, 'other-item-type': 1,
  } });
  const db = priceViews(openPriceFileRead(dir, 'pokemon')!); cleanup(() => db.close());
  expect(db.prepare('SELECT source, external_id, field, currency, valid_from, value_minor FROM v_value ORDER BY external_id, field, valid_from').all()).toEqual([
    { source: 'cardmarket', external_id: '800001', field: 'trend', currency: 'EUR', valid_from: '2026-07-01', value_minor: 3000 },
    { source: 'cardmarket', external_id: '900001', field: 'trend', currency: 'EUR', valid_from: '2026-07-01', value_minor: 150 },
    { source: 'cardmarket', external_id: '900001', field: 'trend', currency: 'EUR', valid_from: '2026-07-02', value_minor: 175 },
    { source: 'cardmarket', external_id: '900001', field: 'trend-holo', currency: 'EUR', valid_from: '2026-07-01', value_minor: 400 },
  ]);
  // Karten an allen drei Kartentagen abgedeckt, Sealed nur am Sealed-Tag (getrennte Beobachtungstage).
  expect(db.prepare('SELECT external_id, field, from_day, to_day FROM v_coverage ORDER BY external_id, field').all()).toEqual([
    { external_id: '800001', field: 'trend', from_day: '2026-07-01', to_day: '2026-07-02' },
    { external_id: '900001', field: 'trend', from_day: '2026-07-01', to_day: '2026-07-04' },
    { external_id: '900001', field: 'trend-holo', from_day: '2026-07-01', to_day: '2026-07-04' },
  ]);
});

test('the registered mapping is the cm_guide mapping for pokemon and cardmarket with the id map from U1', () => {
  expect(priceArchiveMappings()).toContain(pkmnCmGuideArchive);
  const pairs = priceArchiveMappings().map(m => `${m.gameId}/${m.source}`); expect(new Set(pairs).size).toBe(pairs.length);
  expect([pkmnCmGuideArchive.gameId, pkmnCmGuideArchive.source]).toEqual(['pokemon', 'cardmarket']);
  const map = pkmnCmGuideArchive.mapper();
  expect(map({ itemId: 'not-in-map', itemType: 'catalog_card', price: 1, currency: 'EUR', source: 'cm_guide', priceType: 'fair', variant: 'normal' })).toEqual({ skip: 'unmapped' });
});

// TCG-17: eine Preiszeile, deren Cardmarket-ID im Katalog nur Karten mit anderer Nummer trifft (wie `me4-62` → Evolving Skies 212),
// wird übersprungen; ohne PKMN-Nummer oder ohne Katalogtreffer bleibt es wie bisher.
test('card rows whose Cardmarket ID hits only catalog cards with another number are skipped as number-mismatch', async () => {
  const numbered: IdMap = { cards: new Map([['zz1-1', 900001], ['zz1-62', 900002], ['zz1-7', 900007], ['zz1-8', 900008]]), products: new Map(),
    prints: new Map([['zz1-1', { set: 'zz1', number: '1' }], ['zz1-62', { set: 'zz1', number: '62' }], ['zz1-8', { set: 'zz1', number: '8' }]]) };
  const catalog: Record<string, (string | null)[]> = { '900001': ['001'], '900002': ['212'], '900007': ['212'] };
  const cardNumbers = vi.fn(({ externalId }: { source: string; externalId: string }) => catalog[externalId] ?? []);
  const file = join(tmp(), 'archiv.csv.gz');
  writeFileSync(file, gzipSync([HEADER, row('zz1-1', 'catalog_card', 1.5, 'cm_guide', 'fair', 'normal'), row('zz1-62', 'catalog_card', 2, 'cm_guide', 'fair', 'normal'),
    row('zz1-62', 'catalog_card', 3, 'cm_guide', 'fair', 'holo'), row('zz1-7', 'catalog_card', 4, 'cm_guide', 'fair', 'normal'),
    row('zz1-8', 'catalog_card', 5, 'cm_guide', 'fair', 'normal')].join('\n') + '\n'));
  const result = await importPriceArchive(join(tmp(), 'prices'), { mapping: cmGuideArchive(numbered), cardNumbers, file, timezone: 'UTC', now: new Date('2026-10-26T10:00:00Z') });
  expect(result).toMatchObject({ rows: 5, points: 3, skipped: { 'number-mismatch': 2 } });
  expect(cardNumbers).toHaveBeenCalledWith({ source: 'cardmarket', externalId: '900002' });
  // Je Cardmarket-ID einmal nachgeschlagen; zz1-7 ohne PKMN-Nummer wird nicht geprüft.
  expect(cardNumbers.mock.calls.filter(([k]) => k.externalId === '900002')).toHaveLength(1);
  expect(cardNumbers.mock.calls.some(([k]) => k.externalId === '900007')).toBe(false);
  const usd = pptUsdMapper(numbered, () => ({ externalId: '900002:Normal', field: 'marketPrice' }), cardNumbers);
  expect(usd({ itemId: 'zz1-62', itemType: 'catalog_card_usd', source: 'ppt_usd', priceType: 'fair', variant: 'normal', price: 1, currency: 'USD' })).toEqual({ skip: 'number-mismatch' });
  expect(usd({ itemId: 'zz1-1', itemType: 'catalog_card_usd', source: 'ppt_usd', priceType: 'fair', variant: 'normal', price: 1, currency: 'USD' })).toEqual({ externalId: '900002:Normal', field: 'marketPrice', group: 'normal' });
});
