// Live measurement (Spec Digimon und Vanguard §4, Abnahme 6), never imported by tests. Only public source data; no production instance.
// Digimon: counts per rule over all Cardmarket singles (code, several products per code, no code; rarity known, open, empty; set names per
// rule). Vanguard: sealed per Cardmarket category, excluded categories.
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createDigimon, digimon, productCode } from '../modules/games/digimon/loader';
import { expansions } from '../modules/games/digimon/expansions';
import { vanguard } from '../modules/games/vanguard/loader';
import { sources } from '../modules/sources';
import { createSourceFetcher } from '../src/core/catalog/fetch';
import type { GameModule } from '../src/core/modules/game-module';
import type { CatalogRecord } from '../src/core/catalog/records';
const list = (kind: string, id: number) => `https://downloads.s3.cardmarket.com/productCatalog/productList/products_${kind}_${id}.json`;
async function main() {
  const output = process.argv[2]; if (!output) throw Error('Usage: tsx scripts/measure-digimon.ts <output.json>');
  const folder = await mkdtemp(join(tmpdir(), 'digimon-measure-'));
  try {
    const signal = new AbortController().signal;
    const f = createSourceFetcher({ sources, cacheDir: folder, version: '0.1.0', signal });
    const load = async (game: GameModule) => { const records: CatalogRecord[] = []; for await (const row of game.load({ fetchJson: f.fetchJson, known: { setState: async () => null, setsToRefresh: async () => [] }, signal, log: () => {} })) records.push(row); return records; };
    const records = await load(digimon);
    const singles = await f.fetchJson('cardmarket', list('singles', 17)) as { createdAt?: string; products: { idProduct: number; name: string }[] };
    const cards = records.filter((r): r is Extract<CatalogRecord, { type: 'card' }> => r.type === 'card');
    const sets = records.filter((r): r is Extract<CatalogRecord, { type: 'set' }> => r.type === 'set');
    const sealed = records.filter((r): r is Extract<CatalogRecord, { type: 'sealed' }> => r.type === 'sealed');
    const withCode = cards.filter(c => !c.number.startsWith('CM'));
    const count = (xs: unknown[]) => xs.length;
    const bare = (await load(createDigimon({}))).filter((r): r is Extract<CatalogRecord, { type: 'set' }> => r.type === 'set');
    const vanguardList = await f.fetchJson('cardmarket', list('nonsingles', 8)) as { createdAt?: string; products: { categoryName: string }[] };
    const vanguardSealed = (await load(vanguard)).filter((r): r is Extract<CatalogRecord, { type: 'sealed' }> => r.type === 'sealed');
    const perCategory = (names: string[]) => Object.fromEntries([...new Set(names)].sort().map(n => [n, count(names.filter(x => x === n))]));
    const summary = {
      recordedAt: new Date().toISOString(), singlesCreatedAt: singles.createdAt ?? null,
      products: { total: singles.products.length, cards: cards.length, withCode: count(withCode), severalPerCode: count(withCode.filter(c => c.number.includes('·'))), withoutCode: count(cards.filter(c => c.number.startsWith('CM'))) },
      rarity: {
        known: count(withCode.filter(c => c.rarity && c.rarity !== '?')), open: count(withCode.filter(c => c.rarity === '?')),
        withoutCode: count(cards.filter(c => c.number.startsWith('CM') && c.rarity)),
        shown: Object.fromEntries([...new Set(cards.map(c => c.rarity ?? '(leer)'))].sort().map(r => [r, count(cards.filter(c => (c.rarity ?? '(leer)') === r))])),
        openCodes: [...new Set(withCode.filter(c => c.rarity === '?').map(c => c.number.split('·')[0]))].sort(),
      },
      sets: { total: sets.length, table: count(sets.filter(s => s.origin.nameEn === 'cardmarket')), rule2: count(sets.filter(s => s.origin.nameEn === 'digimoncardio')), fallback: count(sets.filter(s => s.origin.nameEn === 'packbinder')), tableEntries: Object.keys(expansions).length,
        rule2WithoutTable: count(bare.filter(s => s.origin.nameEn === 'digimoncardio')) },
      sealed: { total: sealed.length, atSet: count(sealed.filter(s => s.setKey)), perCategory: perCategory(sealed.map(s => s.category.value)) },
      vanguard: { listCreatedAt: vanguardList.createdAt ?? null, products: vanguardList.products.length, sealed: vanguardSealed.length, perCategory: perCategory(vanguardSealed.map(s => s.category.value)),
        excluded: perCategory(vanguardList.products.map(p => p.categoryName).filter(c => !vanguard.manifest.sealedCategories.map[c])) },
    };
    // Every single is exactly one card; codes in the number equal the code in the name.
    assert.equal(new Set(cards.map(c => c.sourceKeys[0].externalId)).size, singles.products.length);
    const byId = new Map(cards.map(c => [c.sourceKeys[0].externalId, c]));
    for (const p of singles.products) { const c = byId.get(String(p.idProduct))!; assert.equal(c.number.split('·')[0], productCode(p.name) ?? 'CM' + p.idProduct); }
    await writeFile(output, JSON.stringify(summary, null, 2) + '\n'); console.log(JSON.stringify(summary));
  } finally { await rm(folder, { recursive: true, force: true }); }
}
void main().catch(e => { console.error(e); process.exitCode = 1; });
