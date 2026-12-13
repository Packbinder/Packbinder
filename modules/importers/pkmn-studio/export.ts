import { inflateRawSync } from 'node:zlib';
import { z } from 'zod';

// Konto-Export von PKMN Studio (`GET /api/account/export`, Format `pkmn.studio-datenexport/1`): ZIP mit `daten.json`, je Tabelle
// die Zeilen des Kontos mit SQL-Spaltennamen. Gelesen werden nur `portfolios`, `cards` und `products` und davon nur die Felder unten;
// die CSV-Dateien tragen keine Katalog-ID und bleiben ungelesen (Spec Umzug §1).
/** Grenze für Datei und entpacktes `daten.json`; PKMN Studio kappt seinen Export bei 100 MiB. */
export const PKMN_EXPORT_MAX_BYTES = 100 * 1024 * 1024;
const text = z.string().nullish().transform(v => v ?? null);
const num = z.number().finite().nullish().transform(v => v ?? null);
const folder = z.object({ id: z.number().int(), name: z.string() });
const card = z.object({
  id: z.number().int(), name: z.string(), set_name: text, set_number: text, tcg_card_id: text, condition: text, variant: text, language: text,
  purchase_price: num, purchase_date: text, source_product_id: z.number().int().nullish().transform(v => v ?? null), status: z.string(), notes: text,
  game: text, quantity: z.number().int(), edition: text, portfolio_id: z.number().int().nullish().transform(v => v ?? null),
  grade_company: text, manual_value: num, created_at: text, sold_price: num, sold_date: text, sold_platform: text,
});
const product = z.object({
  id: z.number().int(), name: z.string(), type: z.string(), purchase_price: num, purchase_date: text, quantity: z.number().int(),
  catalog_product_id: z.number().int().nullish().transform(v => v ?? null), shipping_cost: num, condition: text, status: z.string(), language: text,
  notes: text, game: text, portfolio_id: z.number().int().nullish().transform(v => v ?? null), ean: text, sku: text, sku_international: text,
  sold_price: num, sold_date: text, sold_platform: text,
});
const schema = z.object({
  // `abgeschnitten` ist das Oder über alle Tabellen und CSV-Dateien; `tabellen` sagt je Tabelle, ob sie gekappt ist.
  kopf: z.object({ format: z.literal('pkmn.studio-datenexport/1'), abgeschnitten: z.boolean(),
    tabellen: z.record(z.string(), z.object({ abgeschnitten: z.boolean() })).optional() }),
  daten: z.record(z.string(), z.array(z.unknown())),
});
export type PkmnCard = z.infer<typeof card>;
export type PkmnProduct = z.infer<typeof product>;
export type PkmnExport = { daten: { portfolios: z.infer<typeof folder>[]; cards: PkmnCard[]; products: PkmnProduct[] }; otherTables: Record<string, number>;
  truncatedUnreadTables: number };

function tooLarge(): never { throw new Error('Export zu groß'); }
// Liest genau eine Datei `daten.json` aus dem zentralen Verzeichnis eines ZIP (ohne ZIP64, Methode 0 oder 8).
function datenJsonFromZip(zip: Buffer, maxBytes: number): Buffer {
  let end = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 65535); i--) if (zip.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new Error('ZIP ohne zentrales Verzeichnis');
  const count = zip.readUInt16LE(end + 10); let at = zip.readUInt32LE(end + 16);
  const found: { method: number; size: number; raw: number; offset: number }[] = [];
  for (let n = 0; n < count; n++) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error('ZIP beschädigt');
    const nameLength = zip.readUInt16LE(at + 28); const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    if (name === 'daten.json' || name.endsWith('/daten.json')) found.push({ method: zip.readUInt16LE(at + 10), size: zip.readUInt32LE(at + 20), raw: zip.readUInt32LE(at + 24), offset: zip.readUInt32LE(at + 42) });
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  if (found.length !== 1) throw new Error(`ZIP muss genau eine daten.json enthalten (gefunden: ${found.length})`);
  const entry = found[0];
  if (entry.raw > maxBytes) tooLarge();
  if (zip.readUInt32LE(entry.offset) !== 0x04034b50) throw new Error('ZIP beschädigt');
  const start = entry.offset + 30 + zip.readUInt16LE(entry.offset + 26) + zip.readUInt16LE(entry.offset + 28);
  const body = zip.subarray(start, start + entry.size);
  if (entry.method === 0) return body;
  if (entry.method !== 8) throw new Error('ZIP-Methode nicht unterstützt');
  try { return inflateRawSync(body, { maxOutputLength: maxBytes }); }
  catch (error) { if ((error as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') tooLarge(); throw error; }
}
/** Prüft die Größe vor dem Parsen, dann ZIP oder JSON, Format und Kappung; nur Anzahlen fremder Tabellen bleiben. */
export function readPkmnExport(bytes: Uint8Array, opts: { maxBytes?: number } = {}): PkmnExport {
  const maxBytes = opts.maxBytes ?? PKMN_EXPORT_MAX_BYTES; const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (buffer.length > maxBytes) tooLarge();
  const json = buffer.length >= 4 && buffer.readUInt32LE(0) === 0x04034b50 ? datenJsonFromZip(buffer, maxBytes) : buffer;
  if (json.length > maxBytes) tooLarge();
  // Node zitiert bei kaputtem JSON Teile der Eingabe; die Meldung darf keine Inhalte des Exports tragen (Ausgabe nur Anzahlen).
  let raw: unknown;
  try { raw = JSON.parse(json.toString('utf8')); } catch { throw new Error('Export ist kein gültiges JSON'); }
  const doc = schema.parse(raw);
  // Eine gekappte gelesene Tabelle verlöre Zeilen still; dann wird nicht importiert. Ist der Export gekappt, muss jede gelesene
  // Tabelle ausdrücklich als vollständig gemeldet sein. Gekappte ungelesene Tabellen (etwa `price_history`) werden nur gezählt.
  const read = new Set(['portfolios', 'cards', 'products']);
  const tables = doc.kopf.tabellen ?? {};
  const cut = [...read].filter(table => tables[table]?.abgeschnitten ?? doc.kopf.abgeschnitten);
  if (cut.length) throw new Error(`Export ist gekappt (abgeschnitten: ${cut.join(', ')}); nicht importierbar`);
  return {
    daten: { portfolios: z.array(folder).parse(doc.daten.portfolios ?? []), cards: z.array(card).parse(doc.daten.cards ?? []), products: z.array(product).parse(doc.daten.products ?? []) },
    otherTables: Object.fromEntries(Object.entries(doc.daten).filter(([table, rows]) => !read.has(table) && rows.length).map(([table, rows]) => [table, rows.length])),
    truncatedUnreadTables: Object.entries(tables).filter(([table, head]) => !read.has(table) && head.abgeschnitten).length,
  };
}
