import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { CollectionExport, ItemDescriptor, SetDescriptor } from '../../src/core/exchange/format';

// E2E-Testdaten (Plan M5, A4): ein Export über die Karten des synthetischen Pakets, eingespielt mit POST /api/restore
// (ab M5c1). Nur synthetische Zahlen, keine echten Preise.
type Row = { id: string; kind: 'set' | 'card' | 'sealed'; setId?: string; keys: { source: string; externalId: string }[]; fields: Record<string, { value: unknown }> };
const value = <T>(row: Row, key: string, fallback: T) => (row.fields[key]?.value ?? fallback) as T;

/** Objekte eines Spiels aus einer Paketdatei `<spiel>.jsonl.gz` als Export-Beschreibungen. */
export function packageItems(packageDir: string, gameId: string): ItemDescriptor[] {
  const rows = gunzipSync(readFileSync(join(packageDir, `${gameId}.jsonl.gz`))).toString('utf8').trim().split('\n').map(line => JSON.parse(line) as Row);
  const keys = (row: Row) => row.keys.map(({ source, externalId }) => ({ source, externalId }));
  const sets = new Map(rows.filter(r => r.kind === 'set').map(r => [r.id, { id: r.id, code: value(r, 'code', ''), nameEn: value(r, 'nameEn', ''), nameDe: value(r, 'nameDe', null), keys: keys(r) } satisfies SetDescriptor]));
  return rows.filter(r => r.kind !== 'set').map(r => ({
    id: r.id, gameId, kind: r.kind as 'card' | 'sealed', set: r.setId ? sets.get(r.setId) ?? null : null, number: value(r, 'number', null),
    nameEn: value(r, 'nameEn', ''), nameDe: value(r, 'nameDe', null), variants: value(r, 'variants', null), languages: value(r, 'languages', null),
    category: value(r, 'category', null), rarity: value(r, 'rarity', null), editionNote: null, releaseDate: null, keys: keys(r),
  }));
}

function dayBefore(today: string, n: number): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

/**
 * Export mit Ordner, Posten (Kaufpreis, geschenkt zu 0 €, ohne Kaufpreis), einem eigenen Produkt und 30 Tagesständen
 * mit zwei Lücken und zwei Tagen „Quelle aus“.
 */
export function e2eExport(items: ItemDescriptor[], today: string): CollectionExport {
  const card = items.find(i => i.kind === 'card');
  if (!card) throw new Error('E2E-Export braucht eine Karte im Paket');
  const at = `${today}T08:00:00.000Z`;
  // Posten vor der ersten Tagesstand-Preisdatei angelegt (T2.5): der Preisverlauf beginnt beim ältesten Abruf, nicht heute.
  const ownAt = `${dayBefore(today, 40)}T08:00:00.000Z`;
  const variant = card.variants?.[0] ?? null;
  const language = card.languages?.[0] ?? 'en';
  const entry = (id: string, patch: Partial<CollectionExport['entries'][number]>) => ({
    id, itemId: card.id, ownProductId: null, viaOwnProductId: null, quantity: 1, language, variant, condition: 'NM',
    purchaseMinor: null, purchaseCurrency: 'EUR' as const, purchaseDate: null, folderId: null, note: '', createdAt: ownAt, updatedAt: ownAt, ...patch,
  });
  const snapshots: CollectionExport['snapshots'] = [];
  for (let i = 0; i < 30; i++) {
    if (i === 10 || i === 11) continue;
    const off = i === 20 || i === 21;
    const day = dayBefore(today, 29 - i);
    const market = off ? 0 : 3000 + i * 25;
    snapshots.push({
      day, gameId: card.gameId, kind: 'card', purchaseFallbackMinor: off ? 2500 : 0, costMinor: 2500, costPieces: 3, pieces: 4, piecesWithoutValue: 1,
      sources: off ? {} : { cardmarket: { market_minor: market, pieces: 3, purchase_minor: 2500, pieces_without_purchase: 1 } },
      priceDay: off ? null : day, recordedAt: `${day}T21:59:00.000Z`, origin: 'job', timezone: 'Europe/Berlin', hint: off ? ['source-off'] : [],
    });
  }
  return {
    format: 'packbinder-export', version: 1, exportId: 'e2e-synthetic-export', createdAt: at, instance: { packageVersions: {} },
    account: { name: 'E2E', country: 'DE', locale: 'de' }, items: [card],
    folders: [{ id: 'e2e-folder', name: 'Synthetischer Ordner', createdAt: at }],
    entries: [
      entry('e2e-bought', { quantity: 2, purchaseMinor: 1250, purchaseDate: dayBefore(today, 40), folderId: 'e2e-folder' }),
      entry('e2e-gift', { condition: 'EX', purchaseMinor: 0, note: 'Synthetisch geschenkt' }),
      entry('e2e-unknown', { condition: 'LP' }),
      { ...entry('e2e-own', {}), itemId: null, ownProductId: 'e2e-own-product', variant: null, condition: 'sealed', purchaseMinor: 4000 },
    ],
    ownProducts: [{
      id: 'e2e-own-product', gameId: card.gameId, kind: 'sealed', name: 'Synthetische Box', category: 'booster', languages: [language],
      editionNote: null, releaseDate: null, setId: null, set: null, number: null, rarity: null, variants: [], sourceRef: null,
      state: 'private', promotedItemId: null, createdAt: at, restoredItem: null,
    }],
    snapshots, addons: {},
  };
}
