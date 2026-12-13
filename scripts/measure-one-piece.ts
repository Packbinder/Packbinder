// Live measurement (Spec One Piece §4, Abnahme 5), never imported by tests. Only public source data; no production instance.
// Counts per rule over all Cardmarket singles: code, several products per code, no code; rarity unique, open, missing; set names per rule.
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { onePiece, productCode } from '../modules/games/one-piece/loader';
import { expansions } from '../modules/games/one-piece/expansions';
import { sources } from '../modules/sources';
import { createSourceFetcher } from '../src/core/catalog/fetch';
import type { CatalogRecord } from '../src/core/catalog/records';
async function main() {
  const output = process.argv[2]; if (!output) throw Error('Usage: tsx scripts/measure-one-piece.ts <output.json>');
  const folder = await mkdtemp(join(tmpdir(), 'one-piece-measure-'));
  try {
    const signal = new AbortController().signal; const records: CatalogRecord[] = [];
    const f = createSourceFetcher({ sources, cacheDir: folder, version: '0.1.0', signal });
    for await (const row of onePiece.load({ fetchJson: f.fetchJson, known: { setState: async () => null, setsToRefresh: async () => [] }, signal, log: () => {} })) records.push(row);
    const singles = await f.fetchJson('cardmarket', 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_18.json') as { createdAt?: string; products: { idProduct: number; name: string }[] };
    const cards = records.filter((r): r is Extract<CatalogRecord, { type: 'card' }> => r.type === 'card');
    const sets = records.filter((r): r is Extract<CatalogRecord, { type: 'set' }> => r.type === 'set');
    const sealed = records.filter((r): r is Extract<CatalogRecord, { type: 'sealed' }> => r.type === 'sealed');
    const withCode = cards.filter(c => !c.number.startsWith('CM'));
    const count = (xs: unknown[]) => xs.length;
    const summary = {
      recordedAt: new Date().toISOString(), singlesCreatedAt: singles.createdAt ?? null,
      products: { total: singles.products.length, cards: cards.length, withCode: count(withCode), severalPerCode: count(withCode.filter(c => c.number.includes('·'))), withoutCode: count(cards.filter(c => c.number.startsWith('CM'))) },
      rarity: {
        unique: count(withCode.filter(c => c.rarity && !c.rarity.startsWith('?'))), open: count(withCode.filter(c => c.rarity?.startsWith('?'))),
        missingCode: count(withCode.filter(c => !c.rarity)), missingCodePromo: count(withCode.filter(c => !c.rarity && c.number.startsWith('P-'))), withoutCode: count(cards.filter(c => c.number.startsWith('CM') && c.rarity)),
        shown: Object.fromEntries([...new Set(cards.map(c => c.rarity ?? '(leer)'))].sort().map(r => [r, count(cards.filter(c => (c.rarity ?? '(leer)') === r))])),
      },
      sets: { total: sets.length, table: count(sets.filter(s => s.origin.nameEn === 'cardmarket')), rule2: count(sets.filter(s => s.origin.nameEn === 'punkrecords')), rule2NonEnglish: count(sets.filter(s => s.origin.nameEn === 'punkrecords' && s.nameEn.endsWith('(Non-English)'))), fallback: count(sets.filter(s => s.origin.nameEn === 'packbinder')), tableEntries: Object.keys(expansions).length },
      sealed: { total: sealed.length, atSet: count(sealed.filter(s => s.setKey)) },
    };
    // Every single is exactly one card; codes in the number equal the code in the name.
    assert.equal(new Set(cards.map(c => c.sourceKeys[0].externalId)).size, singles.products.length);
    const byId = new Map(cards.map(c => [c.sourceKeys[0].externalId, c]));
    for (const p of singles.products) { const c = byId.get(String(p.idProduct))!; assert.equal(c.number.split('·')[0], productCode(p.name) ?? 'CM' + p.idProduct); }
    await writeFile(output, JSON.stringify(summary, null, 2) + '\n'); console.log(JSON.stringify(summary));
  } finally { await rm(folder, { recursive: true, force: true }); }
}
void main().catch(e => { console.error(e); process.exitCode = 1; });
